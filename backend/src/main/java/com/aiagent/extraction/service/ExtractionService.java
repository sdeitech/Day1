package com.aiagent.extraction.service;

import com.aiagent.dto.PageResponse;
import com.aiagent.exception.AiUnavailableException;
import com.aiagent.exception.BadRequestException;
import com.aiagent.exception.ConflictException;
import com.aiagent.exception.NotFoundException;
import com.aiagent.extraction.config.ExtractionProperties;
import com.aiagent.extraction.document.DocumentGenerator;
import com.aiagent.extraction.dto.ExtractionDtos.*;
import com.aiagent.extraction.entity.ExtractionInput;
import com.aiagent.extraction.entity.ExtractionSession;
import com.aiagent.extraction.entity.InputMode;
import com.aiagent.extraction.model.ExtractionResult;
import com.aiagent.extraction.model.ExtractionResult.FieldResult;
import com.aiagent.extraction.model.ExtractionResult.StatusChange;
import com.aiagent.extraction.model.FieldStatus;
import com.aiagent.extraction.model.GeneratedDocument;
import com.aiagent.extraction.repository.ExtractionSessionRepository;
import com.aiagent.extraction.schema.ExtractionSchema;
import com.aiagent.extraction.schema.ExtractionSchemas;
import com.aiagent.extraction.schema.FieldDef;
import com.aiagent.extraction.transcription.TranscriptionClient;
import com.aiagent.security.AppUserPrincipal;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Sessions of the intake agent. LLM and speech-to-text calls run outside database transactions; the session is
 * re-read and its optimistic-lock version checked before the new result is written, so two concurrent inputs to
 * the same record cannot silently overwrite each other.
 */
@Service
public class ExtractionService {

    private static final Map<String, String> AUDIO_EXTENSIONS = Map.ofEntries(
            Map.entry("audio/webm", "webm"), Map.entry("video/webm", "webm"), Map.entry("audio/ogg", "ogg"),
            Map.entry("audio/mp4", "mp4"), Map.entry("video/mp4", "mp4"), Map.entry("audio/x-m4a", "m4a"),
            Map.entry("audio/m4a", "m4a"), Map.entry("audio/mpeg", "mp3"), Map.entry("audio/mp3", "mp3"),
            Map.entry("audio/wav", "wav"), Map.entry("audio/x-wav", "wav"), Map.entry("audio/wave", "wav"),
            Map.entry("audio/flac", "flac"), Map.entry("audio/x-flac", "flac"));

    private final ExtractionSessionRepository repo;
    private final ExtractionSchemas schemas;
    private final ExtractionEngine engine;
    private final DocumentGenerator documents;
    private final TranscriptionClient transcription;
    private final ExtractionProperties props;
    private final com.aiagent.ai.llm.LlmClient llm;
    private final ObjectMapper mapper;
    private final TransactionTemplate tx;

    public ExtractionService(ExtractionSessionRepository repo, ExtractionSchemas schemas, ExtractionEngine engine,
                             DocumentGenerator documents, TranscriptionClient transcription,
                             ExtractionProperties props, com.aiagent.ai.llm.LlmClient llm, ObjectMapper mapper,
                             PlatformTransactionManager txManager) {
        this.repo = repo;
        this.schemas = schemas;
        this.engine = engine;
        this.documents = documents;
        this.transcription = transcription;
        this.props = props;
        this.llm = llm;
        this.mapper = mapper;
        this.tx = new TransactionTemplate(txManager);
    }

    // ------------------------------------------------------------------ config

    public ExtractionConfigDto config() {
        return new ExtractionConfigDto(llm.isConfigured(), transcription.isAvailable(), props.maxInputChars(),
                props.transcription().maxFileMb(), schemas.all().stream().map(ExtractionService::toDto).toList());
    }

    private static SchemaDto toDto(ExtractionSchema s) {
        return new SchemaDto(s.id(), s.name(), s.description(), s.documentType(),
                s.fields().stream().map(ExtractionService::toDto).toList());
    }

    private static SchemaFieldDto toDto(FieldDef f) {
        return new SchemaFieldDto(f.key(), f.label(), f.section(), f.type(), f.required(), f.description(),
                f.options(), f.itemFields().stream().map(ExtractionService::toDto).toList());
    }

    // ------------------------------------------------------------------ sessions

    public SessionDetailDto create(AppUserPrincipal user, CreateExtractionRequest req) {
        ExtractionSchema schema = schemas.get(req.schemaId());
        InputMode mode = req.mode() == null ? InputMode.TEXT : req.mode();
        String content = clean(req.text());
        String transcript = transcript(List.of(new Segment(mode, content)));

        ExtractionResult result = engine.extract(schema, transcript);
        GeneratedDocument doc = documents.generate(schema, result);

        return tx.execute(st -> {
            ExtractionSession s = new ExtractionSession();
            s.setOwnerId(user.id());
            s.setSchemaId(schema.id());
            s.addInput(mode, content);
            apply(s, schema, result, doc);
            return toDetail(repo.saveAndFlush(s));
        });
    }

    public SessionDetailDto addInput(AppUserPrincipal user, Long id, AddInputRequest req) {
        InputMode mode = req.mode() == null ? InputMode.TEXT : req.mode();
        String content = clean(req.text());
        Snapshot snap = tx.execute(st -> {
            ExtractionSession s = load(user, id);
            return new Snapshot(s.getSchemaId(), s.getVersion(), s.getResult(),
                    s.getInputs().stream().map(i -> new Segment(i.getMode(), i.getContent())).toList());
        });
        ExtractionSchema schema = schemas.get(snap.schemaId());
        List<Segment> segments = new ArrayList<>(snap.segments());
        segments.add(new Segment(mode, content));
        String transcript = transcript(segments);

        ExtractionResult previous = read(snap.resultJson(), ExtractionResult.class);
        ExtractionResult fresh = engine.extract(schema, transcript);
        ExtractionResult result = fresh.withChanges(changes(previous, fresh));
        GeneratedDocument doc = documents.generate(schema, result);

        return tx.execute(st -> {
            ExtractionSession s = load(user, id);
            if (s.getVersion() != snap.version()) {
                throw new ConflictException("This record was updated by another request while processing. "
                        + "Reload it and add your input again.");
            }
            s.addInput(mode, content);
            apply(s, schema, result, doc);
            s.markUpdated();
            return toDetail(repo.saveAndFlush(s));
        });
    }

    public SessionDetailDto get(AppUserPrincipal user, Long id) {
        return tx.execute(st -> toDetail(load(user, id)));
    }

    public PageResponse<SessionSummaryDto> list(AppUserPrincipal user, String schemaId, int page, int size) {
        var pageable = PageRequest.of(Math.max(0, page), Math.min(Math.max(1, size), 100));
        var result = schemaId == null || schemaId.isBlank()
                ? repo.findByOwnerIdOrderByUpdatedAtDesc(user.id(), pageable)
                : repo.findByOwnerIdAndSchemaIdOrderByUpdatedAtDesc(user.id(), schemaId, pageable);
        return PageResponse.of(result, this::toSummary);
    }

    public void delete(AppUserPrincipal user, Long id) {
        tx.executeWithoutResult(st -> repo.delete(load(user, id)));
    }

    // ------------------------------------------------------------------ voice

    public TranscriptionDto transcribe(byte[] audio, String contentType, String schemaId, String language) {
        if (!transcription.isAvailable()) {
            throw new AiUnavailableException("Server-side transcription is not available. Use your browser's "
                    + "dictation, or configure TRANSCRIPTION_API_KEY on the server.");
        }
        if (audio == null || audio.length == 0) {
            throw new BadRequestException("The recording is empty.");
        }
        long max = props.transcription().maxFileMb() * 1024L * 1024L;
        if (audio.length > max) {
            throw new BadRequestException("The recording is larger than " + props.transcription().maxFileMb()
                    + " MB. Record shorter segments.");
        }
        String baseType = contentType == null ? "" : contentType.split(";")[0].trim().toLowerCase(Locale.ROOT);
        String ext = AUDIO_EXTENSIONS.get(baseType);
        if (ext == null) {
            throw new BadRequestException("Unsupported audio format" + (baseType.isEmpty() ? "" : " " + baseType)
                    + ". Use webm, ogg, mp3, mp4/m4a, wav or flac.");
        }
        String hint = schemaId == null || schemaId.isBlank() ? null : schemas.get(schemaId).vocabulary();
        String lang = language == null || !language.matches("[a-zA-Z]{2}") ? null : language.toLowerCase(Locale.ROOT);
        return new TranscriptionDto(transcription.transcribe(audio, "recording." + ext, baseType, lang, hint));
    }

    // ------------------------------------------------------------------ internals

    private record Segment(InputMode mode, String content) {
    }

    private record Snapshot(String schemaId, long version, String resultJson, List<Segment> segments) {
    }

    private String clean(String text) {
        String t = text == null ? "" : text.replace("\r\n", "\n").strip();
        if (t.isEmpty()) {
            throw new BadRequestException("The input is empty.");
        }
        if (t.length() > props.maxInputChars()) {
            throw new BadRequestException("The input is too long (max " + props.maxInputChars() + " characters).");
        }
        return t;
    }

    /** Numbered inputs, oldest first, so the model can apply later corrections. */
    private String transcript(List<Segment> segments) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < segments.size(); i++) {
            Segment s = segments.get(i);
            if (i > 0) {
                sb.append("\n\n");
            }
            sb.append("[Input ").append(i + 1).append(" · ")
                    .append(s.mode() == InputMode.VOICE ? "voice transcript" : "typed text").append("]\n")
                    .append(s.content());
        }
        if (sb.length() > props.maxTranscriptChars()) {
            throw new BadRequestException("This record has reached its size limit ("
                    + props.maxTranscriptChars() + " characters). Start a new record.");
        }
        return sb.toString();
    }

    private void apply(ExtractionSession s, ExtractionSchema schema, ExtractionResult result, GeneratedDocument doc) {
        s.setResult(write(result));
        s.setDocument(write(doc));
        s.setTitle(title(schema, result));
        s.setExtractedCount(result.summary().extracted());
        s.setInferredCount(result.summary().inferred());
        s.setMissingCount(result.summary().missing());
        s.setMissingRequiredCount(result.summary().missingRequired().size());
        s.setComplete(result.summary().complete());
        s.setRevision(s.getRevision() + 1);
    }

    static String title(ExtractionSchema schema, ExtractionResult r) {
        Map<String, Object> v = new HashMap<>();
        r.fields().forEach(f -> {
            if (f.value() != null) {
                v.put(f.key(), f.value());
            }
        });
        String t = switch (schema.id()) {
            case ExtractionSchemas.CLINICAL -> join(" · ", v.get("patient_name"), v.get("patient_id"),
                    v.get("chief_complaint"));
            case ExtractionSchemas.LOGISTICS -> join(" · ",
                    v.getOrDefault("company", v.get("customer_name")),
                    v.containsKey("origin_city") || v.containsKey("destination_city")
                            ? v.getOrDefault("origin_city", "?") + " → " + v.getOrDefault("destination_city", "?")
                            : null);
            default -> "";
        };
        t = t.isBlank() ? "Untitled " + schema.name().toLowerCase(Locale.ROOT) : t;
        return t.length() > 200 ? t.substring(0, 199) + "…" : t;
    }

    private static String join(String sep, Object... parts) {
        return Arrays.stream(parts).filter(Objects::nonNull).map(Object::toString).filter(p -> !p.isBlank())
                .collect(Collectors.joining(sep));
    }

    /** Keys whose status or value differs from the previous run. */
    static List<StatusChange> changes(ExtractionResult previous, ExtractionResult current) {
        if (previous == null) {
            return List.of();
        }
        Map<String, FieldResult> before = new HashMap<>();
        previous.fields().forEach(f -> before.put(f.key(), f));
        List<StatusChange> out = new ArrayList<>();
        for (FieldResult now : current.fields()) {
            FieldResult old = before.get(now.key());
            FieldStatus from = old == null ? FieldStatus.MISSING : old.status();
            boolean valueChanged = old != null && !fingerprint(old).equals(fingerprint(now));
            if (from != now.status() || valueChanged) {
                out.add(new StatusChange(now.key(), now.label(), from, now.status(), valueChanged));
            }
        }
        return out;
    }

    /** Comparable form of a key's value(s), independent of JSON number types. */
    private static String fingerprint(FieldResult r) {
        if (r.items() == null || r.items().isEmpty()) {
            return norm(r.value());
        }
        return r.items().stream().map(i -> i.fields() == null ? norm(i.value())
                        : i.fields().stream().map(f -> norm(f.value())).collect(Collectors.joining("|")))
                .collect(Collectors.joining(";"));
    }

    private static String norm(Object v) {
        if (v == null) {
            return "";
        }
        if (v instanceof Number n) {
            return new BigDecimal(n.toString()).stripTrailingZeros().toPlainString();
        }
        return v.toString().trim().toLowerCase(Locale.ROOT);
    }

    private ExtractionSession load(AppUserPrincipal user, Long id) {
        ExtractionSession s = repo.findById(id).orElseThrow(() -> new NotFoundException("Record not found"));
        if (!s.getOwnerId().equals(user.id()) && !user.isAdmin()) {
            throw new NotFoundException("Record not found"); // do not reveal other users' records
        }
        return s;
    }

    private SessionSummaryDto toSummary(ExtractionSession s) {
        String schemaName = schemas.all().stream().filter(x -> x.id().equals(s.getSchemaId()))
                .map(ExtractionSchema::name).findFirst().orElse(s.getSchemaId());
        return new SessionSummaryDto(s.getId(), s.getSchemaId(), schemaName, s.getTitle(), s.getExtractedCount(),
                s.getInferredCount(), s.getMissingCount(), s.getMissingRequiredCount(), s.isComplete(),
                s.getRevision(), s.getCreatedAt(), s.getUpdatedAt());
    }

    private SessionDetailDto toDetail(ExtractionSession s) {
        List<InputDto> inputs = s.getInputs().stream()
                .sorted(Comparator.comparingInt(ExtractionInput::getSeq))
                .map(i -> new InputDto(i.getSeq(), i.getMode(), i.getContent(), i.getCreatedAt())).toList();
        try {
            return new SessionDetailDto(toSummary(s), inputs, mapper.readTree(s.getResult()),
                    mapper.readTree(s.getDocument()));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Stored extraction is not valid JSON", e);
        }
    }

    private String write(Object o) {
        try {
            return mapper.writeValueAsString(o);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private <T> T read(String json, Class<T> type) {
        try {
            return json == null ? null : mapper.readValue(json, type);
        } catch (JsonProcessingException e) {
            return null; // an unreadable old result only means no change list
        }
    }
}

package com.aiagent.extraction.service;

import com.aiagent.extraction.model.ExtractionResult;
import com.aiagent.extraction.model.ExtractionResult.FieldResult;
import com.aiagent.extraction.model.ExtractionResult.Issue;
import com.aiagent.extraction.model.ExtractionResult.ItemResult;
import com.aiagent.extraction.model.ExtractionResult.Summary;
import com.aiagent.extraction.model.FieldStatus;
import com.aiagent.extraction.schema.ExtractionSchema;
import com.aiagent.extraction.schema.FieldDef;
import com.aiagent.extraction.schema.FieldType;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.text.Normalizer;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Turns the model's raw JSON into a verified {@link ExtractionResult}. The model's status claims are not trusted:
 * <ul>
 *   <li>a value without a usable reading (blank, "unknown", wrong type) becomes MISSING;</li>
 *   <li>EXTRACTED requires an evidence quote that occurs in the input, and for numbers / phone / PIN codes the
 *       quote must contain the value itself — otherwise the key is downgraded to INFERRED;</li>
 *   <li>anything else with a value is INFERRED.</li>
 * </ul>
 * Range and format problems are reported as warnings; they never change a status.
 */
@Component
public class ExtractionNormalizer {

    private static final Set<String> BLANKS = Set.of("", "null", "none", "nil", "unknown", "n/a", "na", "-",
            "not mentioned", "not stated", "not provided", "not specified", "not available", "missing");
    private static final Pattern NUMBER = Pattern.compile("-?\\d+(?:\\.\\d+)?");
    private static final Pattern THOUSANDS = Pattern.compile("(?<=\\d),(?=\\d{3}\\b)");
    private static final Pattern EMAIL = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");
    private static final int MAX_TEXT = 1000;

    static final String NOTE_UNVERIFIED = "Marked as extracted, but the supporting quote was not found in the input "
            + "— please verify.";
    static final String NOTE_NOT_IN_QUOTE = "The value is not written in the quoted text (converted, computed or "
            + "spelled out) — please verify.";

    public ExtractionResult normalize(ExtractionSchema schema, JsonNode raw, String source, LocalDate today) {
        JsonNode fieldsNode = raw != null && raw.has("fields") ? raw.get("fields") : raw;
        Ctx ctx = new Ctx(matchable(source), today);
        List<FieldResult> results = new ArrayList<>();
        for (FieldDef def : schema.fields()) {
            JsonNode node = lookup(fieldsNode, def.key());
            FieldResult r = def.type().isList() ? list(def, node, ctx) : scalar(def, def.key(), node, ctx);
            if (def.required() && r.status() == FieldStatus.MISSING) {
                ctx.missingRequired.add(def.key());
            }
            results.add(r);
        }
        crossChecks(results, ctx);

        int extracted = 0, inferred = 0, missing = 0;
        for (FieldResult r : results) {
            switch (r.status()) {
                case EXTRACTED -> extracted++;
                case INFERRED -> inferred++;
                case MISSING -> missing++;
            }
        }
        List<String> missingRequired = List.copyOf(ctx.missingRequired);
        Summary summary = new Summary(results.size(), extracted, inferred, missing, missingRequired,
                missingRequired.isEmpty());
        return new ExtractionResult(schema.id(), results, summary, List.copyOf(ctx.warnings), List.of());
    }

    // ------------------------------------------------------------------ scalars

    private FieldResult scalar(FieldDef def, String path, JsonNode node, Ctx ctx) {
        if (isNull(node)) {
            return missing(def, path, null);
        }
        JsonNode valueNode;
        String claimed = null, evidence = null, note = null;
        if (node.isObject() && (node.has("value") || node.has("status"))) {
            valueNode = node.get("value");
            claimed = text(node.get("status"));
            evidence = text(node.get("evidence"));
            note = text(node.get("note"));
        } else {
            valueNode = node; // bare value without provenance
        }
        if (isBlank(valueNode) || "missing".equalsIgnoreCase(claimed)) {
            return missing(def, path, null);
        }
        Object value = coerce(def, path, valueNode, ctx);
        if (value == null) {
            return missing(def, path, "Could not read \"" + truncate(text(valueNode), 80) + "\" as "
                    + def.type().promptName() + ".");
        }

        boolean quoteFound = evidence != null && matches(ctx.source, evidence);
        FieldStatus status;
        if ("extracted".equalsIgnoreCase(claimed) && quoteFound && valueInQuote(def.type(), value, evidence)) {
            status = FieldStatus.EXTRACTED;
        } else {
            status = FieldStatus.INFERRED;
            if ("extracted".equalsIgnoreCase(claimed)) {
                note = quoteFound ? NOTE_NOT_IN_QUOTE : NOTE_UNVERIFIED;
            }
        }
        if (!quoteFound) {
            evidence = null; // never show a quote that is not actually in the input
        }
        validate(def, path, value, ctx);
        return new FieldResult(path, def.label(), def.section(), def.type(), def.required(), status, value,
                truncate(evidence, 300), truncate(note, 300), null);
    }

    private static FieldResult missing(FieldDef def, String path, String note) {
        return new FieldResult(path, def.label(), def.section(), def.type(), def.required(), FieldStatus.MISSING,
                null, null, note, def.type().isList() ? List.of() : null);
    }

    private Object coerce(FieldDef def, String path, JsonNode node, Ctx ctx) {
        String s = text(node);
        return switch (def.type()) {
            case TEXT -> node.isContainerNode() ? null : truncate(s.trim(), MAX_TEXT);
            case INTEGER -> {
                BigDecimal d = decimal(node);
                if (d == null) {
                    yield null;
                }
                try {
                    yield d.stripTrailingZeros().scale() <= 0 ? d.longValueExact() : null;
                } catch (ArithmeticException e) {
                    yield null;
                }
            }
            case NUMBER -> decimal(node);
            case BOOLEAN -> {
                if (node.isBoolean()) {
                    yield node.booleanValue();
                }
                String b = s.trim().toLowerCase(Locale.ROOT);
                yield switch (b) {
                    case "true", "yes", "y" -> Boolean.TRUE;
                    case "false", "no", "n" -> Boolean.FALSE;
                    default -> null;
                };
            }
            case DATE -> {
                try {
                    yield LocalDate.parse(s.trim()).toString();
                } catch (DateTimeParseException e) {
                    yield null;
                }
            }
            case ENUM -> enumValue(def.options(), s);
            case EMAIL -> {
                String e = s.trim().replace(" ", "");
                if (e.isEmpty()) {
                    yield null;
                }
                if (!EMAIL.matcher(e).matches()) {
                    ctx.warn(path, "\"" + truncate(e, 80) + "\" does not look like a valid email address.");
                }
                yield e;
            }
            case PHONE -> {
                String digits = s.replaceAll("\\D", "");
                if (digits.isEmpty()) {
                    yield null;
                }
                if (digits.length() < 7 || digits.length() > 15) {
                    ctx.warn(path, "Phone number has " + digits.length() + " digits — please verify.");
                }
                yield (s.trim().startsWith("+") ? "+" : "") + digits;
            }
            case PINCODE -> {
                String digits = s.replaceAll("\\D", "");
                if (digits.isEmpty()) {
                    yield null;
                }
                if (digits.length() != 6) {
                    ctx.warn(path, "PIN code should have 6 digits, got " + digits.length() + ".");
                }
                yield digits;
            }
            case TEXT_LIST, OBJECT_LIST -> null;
        };
    }

    private static String enumValue(List<String> options, String raw) {
        String v = raw.trim().toLowerCase(Locale.ROOT);
        if (options.contains(v)) {
            return v;
        }
        Map<String, String> aliases = Map.of("m", "male", "man", "male", "boy", "male", "f", "female",
                "woman", "female", "girl", "female", "started", "start", "continued", "continue", "stopped", "stop");
        String alias = aliases.get(v);
        return alias != null && options.contains(alias) ? alias : null;
    }

    private static BigDecimal decimal(JsonNode node) {
        if (node.isNumber()) {
            return node.decimalValue();
        }
        if (!node.isTextual()) {
            return null;
        }
        Matcher m = NUMBER.matcher(THOUSANDS.matcher(node.asText()).replaceAll(""));
        return m.find() ? new BigDecimal(m.group()) : null;
    }

    // ------------------------------------------------------------------ lists

    private FieldResult list(FieldDef def, JsonNode node, Ctx ctx) {
        JsonNode itemsNode = isNull(node) ? null : node.isArray() ? node : node.get("items");
        List<ItemResult> items = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        if (itemsNode != null && itemsNode.isArray()) {
            for (JsonNode item : itemsNode) {
                String path = def.key() + "[" + (items.size() + 1) + "]";
                ItemResult r = def.type() == FieldType.TEXT_LIST ? textItem(def, path, item, ctx)
                        : objectItem(def, path, item, ctx);
                if (r != null && (r.value() == null || seen.add(matchable(r.value().toString())))) {
                    items.add(r);
                }
            }
        }
        FieldStatus status = items.isEmpty() ? FieldStatus.MISSING
                : items.stream().anyMatch(i -> i.status() == FieldStatus.INFERRED) ? FieldStatus.INFERRED
                : FieldStatus.EXTRACTED;
        return new FieldResult(def.key(), def.label(), def.section(), def.type(), def.required(), status, null,
                null, null, List.copyOf(items));
    }

    private ItemResult textItem(FieldDef def, String path, JsonNode item, Ctx ctx) {
        FieldDef textDef = FieldDef.of(def.key(), def.label(), def.section(), FieldType.TEXT, false,
                def.description());
        FieldResult r = scalar(textDef, path, item, ctx);
        return r.status() == FieldStatus.MISSING ? null
                : new ItemResult(r.status(), r.value(), r.evidence(), r.note(), null);
    }

    private ItemResult objectItem(FieldDef def, String path, JsonNode item, Ctx ctx) {
        if (isNull(item)) {
            return null;
        }
        JsonNode sub = item.has("fields") ? item.get("fields") : item;
        List<FieldResult> fields = new ArrayList<>();
        List<String> missingRequired = new ArrayList<>();
        for (FieldDef sf : def.itemFields()) {
            String subPath = path + "." + sf.key();
            FieldResult r = scalar(sf, subPath, sub.get(sf.key()), ctx);
            if (sf.required() && r.status() == FieldStatus.MISSING) {
                missingRequired.add(subPath);
            }
            fields.add(r);
        }
        if (fields.stream().allMatch(f -> f.status() == FieldStatus.MISSING)) {
            return null;
        }
        ctx.missingRequired.addAll(missingRequired);
        FieldStatus status = fields.stream().anyMatch(f -> f.status() == FieldStatus.INFERRED)
                ? FieldStatus.INFERRED : FieldStatus.EXTRACTED;
        return new ItemResult(status, null, null, null, List.copyOf(fields));
    }

    // ------------------------------------------------------------------ checks

    private static void validate(FieldDef def, String path, Object value, Ctx ctx) {
        if (value instanceof Number n && (def.min() != null || def.max() != null)) {
            double d = n.doubleValue();
            if ((def.min() != null && d < def.min()) || (def.max() != null && d > def.max())) {
                ctx.warn(path, def.label() + " " + value + " is outside the expected range "
                        + fmt(def.min()) + "–" + fmt(def.max()) + ".");
            }
        }
        if (def.type() == FieldType.DATE && def.notPast() && LocalDate.parse((String) value).isBefore(ctx.today)) {
            ctx.warn(path, def.label() + " " + value + " is in the past.");
        }
    }

    private static void crossChecks(List<FieldResult> results, Ctx ctx) {
        Map<String, Object> values = new HashMap<>();
        results.forEach(r -> {
            if (r.value() != null) {
                values.put(r.key(), r.value());
            }
        });
        if (values.get("vitals.bp_systolic") instanceof Number sys
                && values.get("vitals.bp_diastolic") instanceof Number dia
                && sys.doubleValue() <= dia.doubleValue()) {
            ctx.warn("vitals.bp_systolic", "Systolic (" + sys + ") should be higher than diastolic (" + dia + ").");
        }
    }

    /** For numbers and digit strings, the quote must contain the value as written. */
    private static boolean valueInQuote(FieldType type, Object value, String evidence) {
        return switch (type) {
            case INTEGER, NUMBER -> {
                BigDecimal v = new BigDecimal(value.toString());
                Matcher m = NUMBER.matcher(THOUSANDS.matcher(evidence).replaceAll(""));
                while (m.find()) {
                    if (new BigDecimal(m.group()).compareTo(v) == 0) {
                        yield true;
                    }
                }
                yield false;
            }
            case PHONE, PINCODE -> {
                String digits = value.toString().replaceAll("\\D", "");
                String quoteDigits = evidence.replaceAll("\\D", "");
                // A phone may be quoted without its country code.
                yield quoteDigits.contains(digits) || (digits.length() > 10
                        && quoteDigits.contains(digits.substring(digits.length() - 10)));
            }
            default -> true;
        };
    }

    // ------------------------------------------------------------------ helpers

    private static JsonNode lookup(JsonNode fields, String key) {
        if (fields == null || !fields.isObject()) {
            return null;
        }
        if (fields.has(key)) {
            return fields.get(key);
        }
        int dot = key.indexOf('.');
        if (dot > 0) { // tolerate {"vitals": {"bp_systolic": …}}
            JsonNode parent = fields.get(key.substring(0, dot));
            return parent != null && parent.isObject() ? parent.get(key.substring(dot + 1)) : null;
        }
        return null;
    }

    /** Lower-case, accent- and punctuation-insensitive form used to find quotes in the input. */
    static String matchable(String s) {
        if (s == null) {
            return "";
        }
        String n = Normalizer.normalize(s, Normalizer.Form.NFKD).replaceAll("\\p{M}", "");
        return n.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", " ").trim();
    }

    private static boolean matches(String normalizedSource, String quote) {
        String q = matchable(quote);
        return !q.isEmpty() && (" " + normalizedSource + " ").contains(" " + q + " ");
    }

    private static boolean isNull(JsonNode n) {
        return n == null || n.isNull() || n.isMissingNode();
    }

    private static boolean isBlank(JsonNode n) {
        return isNull(n) || (n.isTextual() && BLANKS.contains(n.asText().trim().toLowerCase(Locale.ROOT)));
    }

    private static String text(JsonNode n) {
        return isNull(n) ? null : n.isValueNode() ? n.asText() : n.toString();
    }

    private static String truncate(String s, int max) {
        return s == null || s.length() <= max ? s : s.substring(0, max) + "…";
    }

    private static String fmt(Double d) {
        return d == null ? "" : d == Math.rint(d) ? String.valueOf(d.longValue()) : d.toString();
    }

    private static final class Ctx {
        final String source;
        final LocalDate today;
        final List<Issue> warnings = new ArrayList<>();
        final LinkedHashSet<String> missingRequired = new LinkedHashSet<>();

        Ctx(String source, LocalDate today) {
            this.source = source;
            this.today = today;
        }

        void warn(String key, String message) {
            warnings.add(new Issue(key, message));
        }
    }
}

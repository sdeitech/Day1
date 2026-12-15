package com.aiagent.extraction.service;

import com.aiagent.ai.llm.LlmClient;
import com.aiagent.ai.llm.LlmModels.ChatMessage;
import com.aiagent.ai.llm.LlmModels.LlmRequest;
import com.aiagent.ai.llm.LlmModels.LlmResponse;
import com.aiagent.exception.AiUnavailableException;
import com.aiagent.extraction.model.ExtractionResult;
import com.aiagent.extraction.schema.ExtractionSchema;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

/** Runs one extraction: prompt → LLM → JSON parse (one repair attempt) → deterministic normalisation. */
@Component
@RequiredArgsConstructor
public class ExtractionEngine {

    private static final Logger log = LoggerFactory.getLogger(ExtractionEngine.class);

    private final LlmClient llm;
    private final ExtractionPromptBuilder promptBuilder;
    private final ExtractionNormalizer normalizer;
    private final ObjectMapper mapper;
    private final Clock clock;

    public ExtractionResult extract(ExtractionSchema schema, String transcript) {
        LocalDate today = LocalDate.now(clock);
        List<ChatMessage> messages = new ArrayList<>(List.of(
                ChatMessage.system(promptBuilder.systemPrompt(schema, today, clock.getZone())),
                ChatMessage.user("<input>\n" + transcript + "\n</input>")));

        LlmResponse first = llm.chat(new LlmRequest(messages, List.of()));
        JsonNode json = parse(first.content());
        if (json == null) {
            log.info("Extraction reply for schema {} was not valid JSON; asking the model to repair it", schema.id());
            messages.add(ChatMessage.assistant(first.content(), List.of()));
            messages.add(ChatMessage.user("That reply was not a valid JSON object. Reply again with ONLY the JSON "
                    + "object in the required format, nothing else."));
            json = parse(llm.chat(new LlmRequest(messages, List.of())).content());
        }
        if (json == null) {
            throw new AiUnavailableException("The AI returned an unreadable extraction. Please try again.");
        }
        return normalizer.normalize(schema, json, transcript, today);
    }

    /** Parses a JSON object, tolerating markdown fences or text around it. Returns null when impossible. */
    JsonNode parse(String content) {
        if (content == null) {
            return null;
        }
        int start = content.indexOf('{');
        int end = content.lastIndexOf('}');
        if (start < 0 || end <= start) {
            return null;
        }
        try {
            JsonNode node = mapper.readTree(content.substring(start, end + 1));
            return node != null && node.isObject() ? node : null;
        } catch (Exception e) {
            return null;
        }
    }
}

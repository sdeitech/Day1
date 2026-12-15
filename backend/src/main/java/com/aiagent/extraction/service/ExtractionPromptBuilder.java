package com.aiagent.extraction.service;

import com.aiagent.ai.prompts.PromptLoader;
import com.aiagent.extraction.schema.ExtractionSchema;
import com.aiagent.extraction.schema.FieldDef;
import com.aiagent.extraction.schema.FieldType;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.TextStyle;
import java.util.Locale;
import java.util.Map;

/** Renders the extraction system prompt for a schema from {@code prompts/extraction-system.md}. */
@Component
@RequiredArgsConstructor
public class ExtractionPromptBuilder {

    private final PromptLoader prompts;

    public String systemPrompt(ExtractionSchema schema, LocalDate today, ZoneId zone) {
        return prompts.render("extraction-system.md", Map.of(
                "schema_name", schema.name(),
                "schema_description", schema.description(),
                "today", today.toString(),
                "weekday", today.getDayOfWeek().getDisplayName(TextStyle.FULL, Locale.ENGLISH),
                "timezone", zone.getId(),
                "field_spec", fieldSpec(schema),
                "instructions", schema.instructions()));
    }

    static String fieldSpec(ExtractionSchema schema) {
        StringBuilder sb = new StringBuilder();
        for (FieldDef f : schema.fields()) {
            line(sb, f, "");
            for (FieldDef sub : f.itemFields()) {
                line(sb, sub, "    ");
            }
        }
        return sb.toString().stripTrailing();
    }

    private static void line(StringBuilder sb, FieldDef f, String indent) {
        sb.append(indent).append("- `").append(f.key()).append("` (");
        sb.append(f.type() == FieldType.ENUM ? "one of: " + String.join(" | ", f.options()) : f.type().promptName());
        sb.append(f.required() ? ", REQUIRED" : ", optional").append(") — ").append(f.description());
        if (f.type() == FieldType.OBJECT_LIST) {
            sb.append(" Each item has these sub-keys:");
        }
        sb.append('\n');
    }
}

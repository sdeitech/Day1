package com.aiagent.extraction.dto;

import com.aiagent.extraction.entity.InputMode;
import com.aiagent.extraction.schema.FieldType;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.NotBlank;

import java.time.Instant;
import java.util.List;

public final class ExtractionDtos {
    private ExtractionDtos() {
    }

    public record SchemaFieldDto(String key, String label, String section, FieldType type, boolean required,
                                 String description, List<String> options, List<SchemaFieldDto> itemFields) {
    }

    public record SchemaDto(String id, String name, String description, String documentType,
                            List<SchemaFieldDto> fields) {
    }

    /** What the UI needs to set up the composer: schemas, limits and which voice path is available. */
    public record ExtractionConfigDto(boolean aiConfigured, boolean transcriptionAvailable, int maxInputChars,
                                      int maxAudioMb, List<SchemaDto> schemas) {
    }

    /** @param mode TEXT when typed/pasted, VOICE when it came from a recording (defaults to TEXT) */
    public record CreateExtractionRequest(@NotBlank String schemaId, @NotBlank String text, InputMode mode) {
    }

    public record AddInputRequest(@NotBlank String text, InputMode mode) {
    }

    public record InputDto(int seq, InputMode mode, String content, Instant createdAt) {
    }

    public record SessionSummaryDto(Long id, String schemaId, String schemaName, String title, int extracted,
                                    int inferred, int missing, int missingRequired, boolean complete, int revision,
                                    Instant createdAt, Instant updatedAt) {
    }

    /** @param result an ExtractionResult, @param document a GeneratedDocument (stored JSON, returned as-is) */
    public record SessionDetailDto(SessionSummaryDto session, List<InputDto> inputs, JsonNode result,
                                   JsonNode document) {
    }

    public record TranscriptionDto(String text) {
    }
}

package com.aiagent.extraction.schema;

import java.util.List;

/**
 * A named set of keys to pull out of free text / voice transcripts.
 *
 * @param instructions domain-specific extraction guidance appended to the system prompt
 * @param documentType the generated document, e.g. {@code SOAP_NOTE}
 * @param vocabulary   short domain hint passed to speech-to-text to improve recognition of jargon
 */
public record ExtractionSchema(String id, String name, String description, String instructions,
                               String documentType, String vocabulary, List<FieldDef> fields) {

    public ExtractionSchema {
        fields = List.copyOf(fields);
    }

    public FieldDef field(String key) {
        return fields.stream().filter(f -> f.key().equals(key)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Unknown field " + key + " in schema " + id));
    }
}

package com.aiagent.extraction.model;

import java.util.List;

/**
 * A note generated deterministically from an {@link ExtractionResult} (e.g. a SOAP note). Every line keeps the
 * status of the keys it was built from, so inferred and missing content stays visible in the document.
 *
 * @param text plain-text rendering for copy/paste into other systems
 */
public record GeneratedDocument(String type, String title, List<Section> sections, String text) {

    public record Section(String key, String heading, List<Line> lines) {
    }

    /** @param sourceKeys schema keys the line was built from */
    public record Line(String label, String text, FieldStatus status, List<String> sourceKeys) {
    }
}

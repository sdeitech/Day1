package com.aiagent.extraction.model;

/**
 * Provenance of a key's value.
 * <ul>
 *   <li>{@code EXTRACTED} — stated in the input; the evidence quote was found verbatim in it.</li>
 *   <li>{@code INFERRED} — derived from the input (unit conversion, relative date, pronoun, abbreviation…),
 *       or claimed as extracted without verifiable evidence. Needs a human check.</li>
 *   <li>{@code MISSING} — not present in the input.</li>
 * </ul>
 */
public enum FieldStatus {
    EXTRACTED, INFERRED, MISSING;

    /** The weaker of two statuses (MISSING &lt; INFERRED &lt; EXTRACTED), for composite values. */
    public static FieldStatus weakest(FieldStatus a, FieldStatus b) {
        return a.ordinal() >= b.ordinal() ? a : b;
    }
}

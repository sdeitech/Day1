package com.aiagent.extraction;

import com.aiagent.extraction.document.DocumentGenerator;
import com.aiagent.extraction.model.GeneratedDocument;
import com.aiagent.extraction.model.GeneratedDocument.Line;
import com.aiagent.extraction.schema.ExtractionSchemas;
import com.aiagent.extraction.service.ExtractionNormalizer;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;

import static com.aiagent.extraction.model.FieldStatus.*;
import static org.assertj.core.api.Assertions.assertThat;

class DocumentGeneratorTest {

    final ExtractionSchemas schemas = new ExtractionSchemas();
    final DocumentGenerator generator = new DocumentGenerator();

    GeneratedDocument soap() throws Exception {
        var schema = schemas.get(ExtractionSchemas.CLINICAL);
        var result = new ExtractionNormalizer().normalize(schema,
                new ObjectMapper().readTree(ExtractionFixtures.CONSULT_REPLY), ExtractionFixtures.CONSULT,
                LocalDate.of(2026, 12, 14));
        return generator.generate(schema, result);
    }

    static Line line(GeneratedDocument d, String section, String label) {
        return d.sections().stream().filter(s -> s.key().equals(section)).findFirst().orElseThrow()
                .lines().stream().filter(l -> l.label().equals(label)).findFirst().orElseThrow();
    }

    @Test
    void buildsSoapSectionsFromVerifiedFields() throws Exception {
        var d = soap();
        assertThat(d.type()).isEqualTo("SOAP_NOTE");
        assertThat(d.sections()).extracting(GeneratedDocument.Section::key)
                .containsExactly("patient", "S", "O", "A", "P");

        assertThat(line(d, "S", "Chief complaint").text()).isEqualTo("chest pain");
        Line bp = line(d, "O", "Blood pressure");
        assertThat(bp.text()).isEqualTo("150/95 mmHg");
        assertThat(bp.status()).isEqualTo(INFERRED); // diastolic quote was unverifiable
        assertThat(line(d, "A", "Diagnosis").status()).isEqualTo(MISSING);
        assertThat(line(d, "P", "Follow-up").text()).isEqualTo("2026-12-28");
    }

    @Test
    void planListsEveryMedicationAndFlagsGaps() throws Exception {
        var meds = soap().sections().get(4).lines().stream().filter(l -> l.label().equals("Medication")).toList();
        assertThat(meds).extracting(Line::text).containsExactly(
                "Continue metformin 500 mg, twice daily",
                "Start amlodipine 5 mg, once daily",
                "Stop ibuprofen [dose not documented], [frequency not documented]");
        assertThat(meds).extracting(Line::status).containsExactly(INFERRED, EXTRACTED, INFERRED);
    }

    @Test
    void plainTextMarksInferredAndMissing() throws Exception {
        String text = soap().text();
        assertThat(text).startsWith("SOAP NOTE").contains("SUBJECTIVE", "OBJECTIVE", "ASSESSMENT", "PLAN")
                .contains("- Diagnosis: Not documented [missing]")
                .contains("- Blood pressure: 150/95 mmHg (inferred)")
                .contains("- Chief complaint: chest pain\n");
    }

    @Test
    void logisticsGetsASectionedSummary() throws Exception {
        var schema = schemas.get(ExtractionSchemas.LOGISTICS);
        var result = new ExtractionNormalizer().normalize(schema, new ObjectMapper().readTree("""
                {"fields": {"hazardous": {"value": false, "status": "extracted", "evidence": "not hazardous"}}}"""),
                "it is not hazardous", LocalDate.of(2026, 12, 14));
        var d = generator.generate(schema, result);
        assertThat(d.title()).isEqualTo("Shipment booking summary");
        assertThat(d.sections()).extracting(GeneratedDocument.Section::heading)
                .containsExactly("Customer", "Route", "Cargo", "Schedule & services");
        assertThat(d.text()).contains("- Hazardous: No\n");
    }
}

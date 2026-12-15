package com.aiagent.extraction;

import com.aiagent.extraction.model.ExtractionResult;
import com.aiagent.extraction.model.ExtractionResult.FieldResult;
import com.aiagent.extraction.model.FieldStatus;
import com.aiagent.extraction.schema.ExtractionSchemas;
import com.aiagent.extraction.service.ExtractionNormalizer;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;

import static com.aiagent.extraction.model.FieldStatus.*;
import static org.assertj.core.api.Assertions.assertThat;

class ExtractionNormalizerTest {

    static final LocalDate TODAY = LocalDate.of(2026, 12, 14);
    final ObjectMapper mapper = new ObjectMapper();
    final ExtractionNormalizer normalizer = new ExtractionNormalizer();
    final ExtractionSchemas schemas = new ExtractionSchemas();

    ExtractionResult clinical(String reply, String source) throws Exception {
        return normalizer.normalize(schemas.get(ExtractionSchemas.CLINICAL), mapper.readTree(reply), source, TODAY);
    }

    ExtractionResult logistics(String reply, String source) throws Exception {
        return normalizer.normalize(schemas.get(ExtractionSchemas.LOGISTICS), mapper.readTree(reply), source, TODAY);
    }

    static FieldResult field(ExtractionResult r, String key) {
        return r.fields().stream().filter(f -> f.key().equals(key)).findFirst().orElseThrow();
    }

    @Test
    void assignsVerifiedStatusToEveryKey() throws Exception {
        var r = clinical(ExtractionFixtures.CONSULT_REPLY, ExtractionFixtures.CONSULT);

        assertThat(r.fields()).hasSize(13);
        assertThat(field(r, "patient_name").status()).isEqualTo(EXTRACTED);
        assertThat(field(r, "age").value()).isEqualTo(45L);
        assertThat(field(r, "age").status()).isEqualTo(EXTRACTED);
        assertThat(field(r, "vitals.bp_systolic").status()).isEqualTo(EXTRACTED);
        assertThat(field(r, "history").status()).isEqualTo(INFERRED);
        assertThat(field(r, "diagnosis").status()).isEqualTo(MISSING);
        assertThat(field(r, "follow_up_date").status()).isEqualTo(INFERRED);
        assertThat(field(r, "follow_up_date").value()).isEqualTo("2026-12-28");

        assertThat(r.summary().extracted()).isEqualTo(8);
        assertThat(r.summary().inferred()).isEqualTo(4);
        assertThat(r.summary().missing()).isEqualTo(1);
    }

    @Test
    void extractedClaimWithQuoteNotInInputIsDowngradedAndQuoteDropped() throws Exception {
        var dia = field(clinical(ExtractionFixtures.CONSULT_REPLY, ExtractionFixtures.CONSULT), "vitals.bp_diastolic");
        assertThat(dia.status()).isEqualTo(INFERRED);
        assertThat(dia.value()).isEqualTo(95L);
        assertThat(dia.evidence()).isNull();
        assertThat(dia.note()).contains("not found in the input");
    }

    @Test
    void listItemsCarryTheirOwnStatusAndRequiredSubFieldsAreTracked() throws Exception {
        var r = clinical(ExtractionFixtures.CONSULT_REPLY, ExtractionFixtures.CONSULT);
        var meds = field(r, "medications");
        assertThat(meds.items()).hasSize(3);
        assertThat(meds.status()).isEqualTo(INFERRED); // metformin frequency "BD" → "twice daily"
        assertThat(meds.items().get(0).status()).isEqualTo(INFERRED);
        assertThat(meds.items().get(1).status()).isEqualTo(EXTRACTED);
        assertThat(meds.items().get(2).fields()).filteredOn(f -> f.key().endsWith(".dose"))
                .singleElement().extracting(FieldResult::status).isEqualTo(MISSING);

        assertThat(r.summary().missingRequired())
                .containsExactly("medications[3].dose", "medications[3].frequency");
        assertThat(r.summary().complete()).isFalse();

        // case-insensitive duplicate "ecg" removed
        assertThat(field(r, "investigations").items()).extracting(i -> i.value())
                .containsExactly("ECG", "lipid profile");
    }

    @Test
    void numbersMustAppearInTheQuoteToCountAsExtracted() throws Exception {
        String source = "Ship 2 tonnes of rice in 40 bags. Call 98765 43210.";
        var r = logistics("""
                {"fields": {
                  "weight_kg": {"value": 2000, "status": "extracted", "evidence": "2 tonnes of rice"},
                  "package_count": {"value": "40 bags", "status": "extracted", "evidence": "in 40 bags"},
                  "contact_phone": {"value": "+91 9876543210", "status": "extracted", "evidence": "Call 98765 43210"}
                }}""", source);
        assertThat(field(r, "weight_kg").status()).isEqualTo(INFERRED);
        assertThat(field(r, "weight_kg").value()).isEqualTo(new BigDecimal("2000"));
        assertThat(field(r, "weight_kg").evidence()).isEqualTo("2 tonnes of rice"); // real quote kept
        assertThat(field(r, "package_count").status()).isEqualTo(EXTRACTED);
        assertThat(field(r, "package_count").value()).isEqualTo(40L);
        assertThat(field(r, "contact_phone").status()).isEqualTo(EXTRACTED); // quoted without country code
        assertThat(field(r, "contact_phone").value()).isEqualTo("+919876543210");
    }

    @Test
    void blanksContradictionsAndUnreadableValuesAreMissing() throws Exception {
        var r = clinical("""
                {"fields": {
                  "patient_name": {"value": "unknown", "status": "inferred"},
                  "patient_id": {"value": "P-1", "status": "missing"},
                  "age": {"value": "forty five", "status": "extracted", "evidence": "forty five"},
                  "sex": {"value": "robot", "status": "extracted", "evidence": "robot"}
                }}""", "forty five robot");
        assertThat(field(r, "patient_name").status()).isEqualTo(MISSING);
        assertThat(field(r, "patient_id").status()).isEqualTo(MISSING);
        assertThat(field(r, "age").status()).isEqualTo(MISSING);
        assertThat(field(r, "age").note()).contains("Could not read");
        assertThat(field(r, "sex").status()).isEqualTo(MISSING);
        assertThat(r.summary().missingRequired()).contains("patient_name", "patient_id", "age", "sex",
                "chief_complaint", "duration");
    }

    @Test
    void toleratesNestedKeysBareValuesAndReportsValidationWarnings() throws Exception {
        var r = clinical("""
                {"fields": {
                  "vitals": {"bp_systolic": {"value": 80, "status": "extracted", "evidence": "80 over 90"},
                             "bp_diastolic": 90},
                  "follow_up_date": {"value": "2026-01-02", "status": "extracted", "evidence": "2 January 2026"}
                }}""", "BP 80 over 90, follow up 2 January 2026");
        assertThat(field(r, "vitals.bp_systolic").status()).isEqualTo(EXTRACTED);
        assertThat(field(r, "vitals.bp_diastolic").status()).isEqualTo(INFERRED); // no provenance given
        assertThat(r.warnings()).extracting(w -> w.key())
                .contains("vitals.bp_systolic", "follow_up_date");
    }

    @Test
    void validatesLogisticsFormats() throws Exception {
        var r = logistics("""
                {"fields": {
                  "origin_pincode": {"value": "4000", "status": "extracted", "evidence": "pin 4000"},
                  "contact_email": {"value": "ravi at gmail", "status": "inferred"},
                  "hazardous": {"value": "no", "status": "inferred", "evidence": "regular garments"},
                  "pickup_date": {"value": "2026-12-15", "status": "inferred", "evidence": "tomorrow"}
                }}""", "pin 4000, regular garments, pick up tomorrow");
        assertThat(field(r, "hazardous").value()).isEqualTo(false);
        assertThat(field(r, "hazardous").status()).isEqualTo(INFERRED);
        assertThat(field(r, "pickup_date").evidence()).isEqualTo("tomorrow");
        assertThat(r.warnings()).extracting(w -> w.key()).containsExactlyInAnyOrder("origin_pincode",
                "contact_email");
    }

    @Test
    void emptyReplyMakesEverythingMissing() throws Exception {
        var r = logistics("{}", "hello");
        assertThat(r.fields()).allMatch(f -> f.status() == FieldStatus.MISSING);
        assertThat(r.summary().missingRequired()).hasSize(12);
    }
}

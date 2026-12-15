package com.aiagent.extraction;

import com.aiagent.ai.llm.LlmModels.Role;
import com.aiagent.support.IntegrationTest;
import com.aiagent.support.ScriptedLlmClient;
import com.aiagent.support.StubTranscriptionClient;
import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ExtractionIT extends IntegrationTest {

    @Autowired
    ScriptedLlmClient llm;
    @Autowired
    StubTranscriptionClient stt;

    String staff;

    /** Second run: diagnosis dictated, ibuprofen dose/frequency added. */
    static final String FOLLOW_UP_INPUT = "Diagnosis is essential hypertension. Ibuprofen was 400 mg thrice daily.";
    static final String FOLLOW_UP_REPLY = ExtractionFixtures.CONSULT_REPLY
            .replace("\"diagnosis\": {\"value\": null, \"status\": \"missing\"}",
                    "\"diagnosis\": {\"value\": \"essential hypertension\", \"status\": \"extracted\", "
                            + "\"evidence\": \"Diagnosis is essential hypertension\"}")
            .replace("\"dose\": {\"value\": null, \"status\": \"missing\"}",
                    "\"dose\": {\"value\": \"400 mg\", \"status\": \"extracted\", \"evidence\": \"Ibuprofen was 400 mg\"}")
            .replace("\"frequency\": {\"value\": null, \"status\": \"missing\"}",
                    "\"frequency\": {\"value\": \"thrice daily\", \"status\": \"extracted\", \"evidence\": \"400 mg thrice daily\"}");

    @BeforeEach
    void setUp() throws Exception {
        llm.reset();
        stt.available = true;
        staff = registerWithRole("STAFF");
    }

    JsonNode create(String token, String text, String mode, int expected) throws Exception {
        return body(mvc.perform(post("/api/extractions").header("Authorization", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(toJson(Map.of("schemaId", "clinical_consult", "text", text, "mode", mode))))
                .andExpect(status().is(expected)));
    }

    static JsonNode field(JsonNode detail, String key) {
        for (JsonNode f : detail.at("/result/fields")) {
            if (f.get("key").asText().equals(key)) {
                return f;
            }
        }
        throw new AssertionError("no field " + key);
    }

    @Test
    void onlyStaffCanUseTheIntakeAgent() throws Exception {
        String customer = registerCustomer();
        mvc.perform(get("/api/extractions/config").header("Authorization", customer)).andExpect(status().isForbidden());
        mvc.perform(get("/api/extractions/config")).andExpect(status().isUnauthorized());

        var config = body(mvc.perform(get("/api/extractions/config").header("Authorization", staff))
                .andExpect(status().isOk()));
        assertThat(config.get("transcriptionAvailable").asBoolean()).isTrue();
        assertThat(config.get("schemas")).extracting(s -> s.get("id").asText())
                .containsExactly("clinical_consult", "shipment_booking");
    }

    @Test
    void textToStructuredRecordAndSoapNoteThenMoreInputUpdatesStatuses() throws Exception {
        llm.thenText(ExtractionFixtures.CONSULT_REPLY);
        var first = create(staff, ExtractionFixtures.CONSULT, "TEXT", 201);

        // the model got the schema and the delimited input
        var req = llm.lastRequest();
        assertThat(req.tools()).isEmpty();
        assertThat(req.messages().get(0).content()).contains("`vitals.bp_systolic`", "`medications`", "REQUIRED");
        assertThat(req.messages().get(1).role()).isEqualTo(Role.USER);
        assertThat(req.messages().get(1).content()).startsWith("<input>\n[Input 1 · typed text]\nPatient Ravi");

        long id = first.at("/session/id").asLong();
        assertThat(first.at("/session/title").asText()).isEqualTo("Ravi Kumar · MRN-4471 · chest pain");
        assertThat(first.at("/session/complete").asBoolean()).isFalse();
        assertThat(field(first, "vitals.bp_diastolic").get("status").asText()).isEqualTo("INFERRED");
        assertThat(field(first, "diagnosis").get("status").asText()).isEqualTo("MISSING");
        assertThat(first.at("/result/summary/missingRequired")).extracting(JsonNode::asText)
                .containsExactly("medications[3].dose", "medications[3].frequency");
        assertThat(first.at("/result/changes")).isEmpty();
        assertThat(first.at("/document/type").asText()).isEqualTo("SOAP_NOTE");
        assertThat(first.at("/document/text").asText()).contains("- Diagnosis: Not documented [missing]");

        // dictate the missing pieces
        llm.thenText(FOLLOW_UP_REPLY);
        var second = body(mvc.perform(post("/api/extractions/" + id + "/inputs").header("Authorization", staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(toJson(Map.of("text", FOLLOW_UP_INPUT, "mode", "VOICE"))))
                .andExpect(status().isOk()));
        assertThat(llm.lastRequest().messages().get(1).content())
                .contains("[Input 1 · typed text]", "[Input 2 · voice transcript]\n" + FOLLOW_UP_INPUT);

        assertThat(second.at("/session/revision").asInt()).isEqualTo(2);
        assertThat(second.at("/session/complete").asBoolean()).isTrue();
        assertThat(second.get("inputs")).extracting(i -> i.get("mode").asText()).containsExactly("TEXT", "VOICE");
        assertThat(field(second, "diagnosis").get("status").asText()).isEqualTo("EXTRACTED");

        List<String> changes = new ArrayList<>();
        second.at("/result/changes").forEach(c -> changes.add(c.get("key").asText() + ":" + c.get("from").asText()
                + "→" + c.get("to").asText() + (c.get("valueChanged").asBoolean() ? "*" : "")));
        assertThat(changes).containsExactlyInAnyOrder("diagnosis:MISSING→EXTRACTED*",
                "medications:INFERRED→INFERRED*");
        assertThat(second.at("/document/text").asText())
                .contains("- Diagnosis: essential hypertension\n", "Stop ibuprofen 400 mg, thrice daily");

        // persisted and listed
        var list = body(mvc.perform(get("/api/extractions?schema=clinical_consult").header("Authorization", staff))
                .andExpect(status().isOk()));
        assertThat(list.get("content")).singleElement()
                .satisfies(s -> assertThat(s.get("missingRequired").asInt()).isZero());
        var fetched = body(mvc.perform(get("/api/extractions/" + id).header("Authorization", staff))
                .andExpect(status().isOk()));
        assertThat(fetched.get("result")).isEqualTo(second.get("result"));

        // private to the owner
        String otherStaff = registerWithRole("STAFF");
        mvc.perform(get("/api/extractions/" + id).header("Authorization", otherStaff)).andExpect(status().isNotFound());
        mvc.perform(delete("/api/extractions/" + id).header("Authorization", otherStaff))
                .andExpect(status().isNotFound());
        mvc.perform(delete("/api/extractions/" + id).header("Authorization", staff)).andExpect(status().isNoContent());
        mvc.perform(get("/api/extractions/" + id).header("Authorization", staff)).andExpect(status().isNotFound());
    }

    @Test
    void repairsNonJsonReplyOnceThenGivesUpWithoutSaving() throws Exception {
        llm.thenText("Sure! Here is what I found: the patient is Ravi.")
                .thenText("```json\n" + ExtractionFixtures.CONSULT_REPLY + "\n```");
        create(staff, ExtractionFixtures.CONSULT, "TEXT", 201);
        assertThat(llm.requests).hasSize(2);

        llm.reset();
        llm.thenText("no json").thenText("still no json");
        var err = create(staff, ExtractionFixtures.CONSULT, "TEXT", 503);
        assertThat(err.get("code").asText()).isEqualTo("AI_UNAVAILABLE");
        var list = body(mvc.perform(get("/api/extractions").header("Authorization", staff)));
        assertThat(list.get("totalElements").asInt()).isEqualTo(1);
    }

    @Test
    void rejectsEmptyOrUnknownInput() throws Exception {
        create(staff, "   ", "TEXT", 400);
        mvc.perform(post("/api/extractions").header("Authorization", staff).contentType(MediaType.APPLICATION_JSON)
                        .content(toJson(Map.of("schemaId", "nope", "text", "hello"))))
                .andExpect(status().isNotFound());
        assertThat(llm.requests).isEmpty();
    }

    @Test
    void transcribesAudioWithSchemaVocabulary() throws Exception {
        var audio = new MockMultipartFile("file", "blob", "audio/webm;codecs=opus", new byte[]{1, 2, 3});
        var res = body(mvc.perform(multipart("/api/extractions/transcribe").file(audio)
                        .param("schemaId", "clinical_consult").header("Authorization", staff))
                .andExpect(status().isOk()));
        assertThat(res.get("text").asText()).isEqualTo(stt.text);
        assertThat(stt.lastFilename).isEqualTo("recording.webm");
        assertThat(stt.lastPrompt).contains("Blood pressure");

        var text = new MockMultipartFile("file", "notes.txt", "text/plain", new byte[]{1});
        mvc.perform(multipart("/api/extractions/transcribe").file(text).header("Authorization", staff))
                .andExpect(status().isBadRequest());

        stt.available = false;
        mvc.perform(multipart("/api/extractions/transcribe").file(audio).header("Authorization", staff))
                .andExpect(status().isServiceUnavailable());
    }
}

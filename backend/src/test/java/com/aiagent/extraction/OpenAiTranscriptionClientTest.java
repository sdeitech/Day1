package com.aiagent.extraction;

import com.aiagent.config.AppProperties;
import com.aiagent.exception.AiUnavailableException;
import com.aiagent.extraction.config.ExtractionProperties;
import com.aiagent.extraction.transcription.OpenAiTranscriptionClient;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OpenAiTranscriptionClientTest {

    static OpenAiTranscriptionClient client(String sttKey, String openAiKey, boolean freeOnly) {
        var ai = new AppProperties.Ai(new AppProperties.Ai.OpenAi(openAiKey, "https://api.openai.com/v1",
                "gpt-4o-mini", null, 30, freeOnly), 8, 40, "UTC");
        var props = new ExtractionProperties(20000, 60000,
                new ExtractionProperties.Transcription(sttKey, "", "whisper-1", 60, 25));
        return new OpenAiTranscriptionClient(props, new AppProperties(null, null, null, ai, null, null),
                new ObjectMapper());
    }

    @Test
    void blankTranscriptionKeyFallsBackToOpenAiKey() {
        assertThat(client("", "sk-test", false).isAvailable()).isTrue();
        assertThat(client("gsk-test", "", false).isAvailable()).isTrue();
        assertThat(client("", "", false).isAvailable()).isFalse();
    }

    @Test
    void freeModelsOnlyGuardDisablesPaidTranscriptionBeforeAnyCall() {
        var c = client("sk-test", "sk-test", true);
        assertThat(c.isAvailable()).isFalse();
        assertThatThrownBy(() -> c.transcribe(new byte[]{1}, "a.webm", "audio/webm", null, null))
                .isInstanceOf(AiUnavailableException.class).hasMessageContaining("FREE_MODELS_ONLY");
    }
}

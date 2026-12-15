package com.aiagent.support;

import com.aiagent.extraction.transcription.TranscriptionClient;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

/** Returns a fixed transcript and records the last call. */
public class StubTranscriptionClient implements TranscriptionClient {

    public volatile boolean available = true;
    public volatile String text = "Patient is a 52 year old man.";
    public volatile String lastFilename;
    public volatile String lastPrompt;

    @Override
    public String transcribe(byte[] audio, String filename, String contentType, String language, String prompt) {
        lastFilename = filename;
        lastPrompt = prompt;
        return text;
    }

    @Override
    public boolean isAvailable() {
        return available;
    }

    @TestConfiguration
    public static class Config {
        @Bean
        @Primary
        public StubTranscriptionClient stubTranscriptionClient() {
            return new StubTranscriptionClient();
        }
    }
}

package com.aiagent.extraction.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * @param maxInputChars      limit for one text / transcribed input
 * @param maxTranscriptChars limit for all inputs of a session together (sent to the model on every run)
 */
@ConfigurationProperties(prefix = "app.extraction")
public record ExtractionProperties(int maxInputChars, int maxTranscriptChars, Transcription transcription) {

    /**
     * Speech-to-text over an OpenAI-compatible {@code /audio/transcriptions} endpoint (OpenAI Whisper, Groq, a
     * local whisper server…). A blank key or URL falls back to the OpenAI chat settings (done in code, because an
     * empty environment variable does not trigger a Spring placeholder default).
     */
    public record Transcription(String apiKey, String baseUrl, String model, int timeoutSeconds, int maxFileMb) {
    }
}

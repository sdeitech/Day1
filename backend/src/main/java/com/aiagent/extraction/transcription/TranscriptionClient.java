package com.aiagent.extraction.transcription;

/** Speech-to-text. */
public interface TranscriptionClient {

    /**
     * @param prompt optional vocabulary hint (domain terms) to improve recognition
     * @throws com.aiagent.exception.AiUnavailableException when not available or the provider fails
     */
    String transcribe(byte[] audio, String filename, String contentType, String language, String prompt);

    /** Whether server-side transcription can be used (configured and allowed). */
    boolean isAvailable();
}

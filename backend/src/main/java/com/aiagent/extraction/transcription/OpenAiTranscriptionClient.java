package com.aiagent.extraction.transcription;

import com.aiagent.config.AppProperties;
import com.aiagent.exception.AiUnavailableException;
import com.aiagent.extraction.config.ExtractionProperties;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

import java.net.http.HttpClient;
import java.time.Duration;

/** OpenAI-compatible {@code POST /audio/transcriptions} (multipart). The API key never leaves the server. */
@Component
public class OpenAiTranscriptionClient implements TranscriptionClient {

    private static final Logger log = LoggerFactory.getLogger(OpenAiTranscriptionClient.class);

    private final ExtractionProperties.Transcription config;
    private final String apiKey;
    private final boolean freeModelsOnly;
    private final ObjectMapper mapper;
    private final RestClient http;

    public OpenAiTranscriptionClient(ExtractionProperties props, AppProperties appProps, ObjectMapper mapper) {
        this.config = props.transcription();
        var openai = appProps.ai() == null ? null : appProps.ai().openai();
        this.apiKey = firstNonBlank(config.apiKey(), openai == null ? null : openai.apiKey());
        String baseUrl = firstNonBlank(config.baseUrl(), openai == null ? null : openai.baseUrl(),
                "https://api.openai.com/v1");
        this.freeModelsOnly = openai != null && openai.freeModelsOnly();
        this.mapper = mapper;
        var factory = new JdkClientHttpRequestFactory(
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build());
        factory.setReadTimeout(Duration.ofSeconds(Math.max(10, config.timeoutSeconds())));
        this.http = RestClient.builder().baseUrl(baseUrl).requestFactory(factory).build();
    }

    private boolean configured() {
        return apiKey != null && config.model() != null && !config.model().isBlank();
    }

    @Override
    public boolean isAvailable() {
        // Speech-to-text models are paid; honour the platform's "free models only" guard.
        return configured() && !freeModelsOnly;
    }

    private static String firstNonBlank(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) {
                return v;
            }
        }
        return null;
    }

    @Override
    public String transcribe(byte[] audio, String filename, String contentType, String language, String prompt) {
        if (!configured()) {
            throw new AiUnavailableException("Server-side transcription is not configured. Set TRANSCRIPTION_API_KEY "
                    + "(or OPENAI_API_KEY) on the server, or use your browser's dictation.");
        }
        if (freeModelsOnly) {
            throw new AiUnavailableException("Server-side transcription is disabled while OPENAI_FREE_MODELS_ONLY=true. "
                    + "Use your browser's dictation instead.");
        }
        MultiValueMap<String, Object> form = new LinkedMultiValueMap<>();
        HttpHeaders fileHeaders = new HttpHeaders();
        fileHeaders.setContentType(MediaType.parseMediaType(contentType));
        form.add("file", new org.springframework.http.HttpEntity<>(new ByteArrayResource(audio) {
            @Override
            public String getFilename() {
                return filename;
            }
        }, fileHeaders));
        form.add("model", config.model());
        form.add("response_format", "json");
        if (language != null && !language.isBlank()) {
            form.add("language", language);
        }
        if (prompt != null && !prompt.isBlank()) {
            form.add("prompt", prompt);
        }
        try {
            String raw = http.post().uri("/audio/transcriptions")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + apiKey)
                    .contentType(MediaType.MULTIPART_FORM_DATA)
                    .body(form)
                    .retrieve()
                    .body(String.class);
            JsonNode json = raw == null || raw.isBlank() ? null : mapper.readTree(raw);
            if (json == null || !json.hasNonNull("text")) {
                throw new AiUnavailableException("The transcription service returned an empty response.");
            }
            return json.get("text").asText().trim();
        } catch (RestClientResponseException e) {
            int status = e.getStatusCode().value();
            log.warn("Transcription failed with HTTP {}: {}", status, e.getResponseBodyAsString());
            throw new AiUnavailableException(switch (status) {
                case 400 -> "The audio could not be transcribed. Try a different recording or format.";
                case 401, 403 -> "The transcription provider rejected the server's API key.";
                case 404 -> "The transcription model '" + config.model() + "' or endpoint is not available.";
                case 413 -> "The recording is too large for the transcription service.";
                case 429 -> "The transcription service is busy or the quota was exceeded. Please try again shortly.";
                default -> "The transcription service is temporarily unavailable. Please try again.";
            });
        } catch (RestClientException | com.fasterxml.jackson.core.JsonProcessingException e) {
            log.warn("Transcription call failed: {}", e.getMessage());
            throw new AiUnavailableException("Could not reach the transcription service. Please try again.");
        }
    }
}

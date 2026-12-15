package com.aiagent.extraction.controller;

import com.aiagent.dto.PageResponse;
import com.aiagent.exception.BadRequestException;
import com.aiagent.extraction.dto.ExtractionDtos.*;
import com.aiagent.extraction.service.ExtractionService;
import com.aiagent.security.CurrentUser;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;

/** Intake agent: voice / text → structured record with per-key status → SOAP note or summary. Staff only. */
@RestController
@RequestMapping("/api/extractions")
@PreAuthorize("hasAnyRole('ADMIN','STAFF')")
@RequiredArgsConstructor
public class ExtractionController {

    private final ExtractionService service;

    @GetMapping("/config")
    public ExtractionConfigDto config() {
        return service.config();
    }

    @GetMapping
    public PageResponse<SessionSummaryDto> list(@RequestParam(required = false) String schema,
                                                @RequestParam(defaultValue = "0") int page,
                                                @RequestParam(defaultValue = "20") int size) {
        return service.list(CurrentUser.get(), schema, page, size);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public SessionDetailDto create(@Valid @RequestBody CreateExtractionRequest req) {
        return service.create(CurrentUser.get(), req);
    }

    @GetMapping("/{id}")
    public SessionDetailDto get(@PathVariable Long id) {
        return service.get(CurrentUser.get(), id);
    }

    /** Adds more input (e.g. the doctor dictates the missing items) and re-runs extraction over all inputs. */
    @PostMapping("/{id}/inputs")
    public SessionDetailDto addInput(@PathVariable Long id, @Valid @RequestBody AddInputRequest req) {
        return service.addInput(CurrentUser.get(), id, req);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable Long id) {
        service.delete(CurrentUser.get(), id);
    }

    /** Speech-to-text only; the returned text is reviewed by the user and then submitted as a VOICE input. */
    @PostMapping(path = "/transcribe", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public TranscriptionDto transcribe(@RequestParam("file") MultipartFile file,
                                       @RequestParam(required = false) String schemaId,
                                       @RequestParam(required = false) String language) {
        try {
            return service.transcribe(file.getBytes(), file.getContentType(), schemaId, language);
        } catch (IOException e) {
            throw new BadRequestException("Could not read the uploaded recording.");
        }
    }
}

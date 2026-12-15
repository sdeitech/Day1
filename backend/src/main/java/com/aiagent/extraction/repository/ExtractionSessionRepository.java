package com.aiagent.extraction.repository;

import com.aiagent.extraction.entity.ExtractionSession;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ExtractionSessionRepository extends JpaRepository<ExtractionSession, Long> {

    Page<ExtractionSession> findByOwnerIdOrderByUpdatedAtDesc(Long ownerId, Pageable pageable);

    Page<ExtractionSession> findByOwnerIdAndSchemaIdOrderByUpdatedAtDesc(Long ownerId, String schemaId,
                                                                          Pageable pageable);
}

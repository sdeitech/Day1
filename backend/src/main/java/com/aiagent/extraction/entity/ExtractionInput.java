package com.aiagent.extraction.entity;

import com.aiagent.entity.BaseEntity;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
@Entity
@Table(name = "extraction_inputs")
public class ExtractionInput extends BaseEntity {

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "session_id", nullable = false)
    private ExtractionSession session;

    @Column(nullable = false)
    private int seq;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 10)
    private InputMode mode;

    @Column(nullable = false, columnDefinition = "text")
    private String content;
}

package com.aiagent.extraction.entity;

import com.aiagent.entity.BaseEntity;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.util.ArrayList;
import java.util.List;

/**
 * One record being built from one or more inputs. Every new input re-runs extraction over all inputs, so the
 * stored result always reflects the latest status of every key.
 */
@Getter
@Setter
@Entity
@Table(name = "extraction_sessions")
public class ExtractionSession extends BaseEntity {

    @Column(name = "owner_id", nullable = false)
    private Long ownerId;

    @Column(name = "schema_id", nullable = false, length = 50)
    private String schemaId;

    @Column(nullable = false, length = 200)
    private String title;

    /** {@link com.aiagent.extraction.model.ExtractionResult} as JSON. */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private String result;

    /** {@link com.aiagent.extraction.model.GeneratedDocument} as JSON. */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private String document;

    @Column(name = "extracted_count", nullable = false)
    private int extractedCount;

    @Column(name = "inferred_count", nullable = false)
    private int inferredCount;

    @Column(name = "missing_count", nullable = false)
    private int missingCount;

    @Column(name = "missing_required_count", nullable = false)
    private int missingRequiredCount;

    @Column(nullable = false)
    private boolean complete;

    /** Number of extraction runs (= number of inputs). */
    @Column(nullable = false)
    private int revision;

    @Version
    @Column(nullable = false)
    private long version;

    @OneToMany(mappedBy = "session", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("seq ASC")
    private List<ExtractionInput> inputs = new ArrayList<>();

    public ExtractionInput addInput(InputMode mode, String content) {
        ExtractionInput in = new ExtractionInput();
        in.setSession(this);
        in.setSeq(inputs.size() + 1);
        in.setMode(mode);
        in.setContent(content);
        inputs.add(in);
        return in;
    }
}

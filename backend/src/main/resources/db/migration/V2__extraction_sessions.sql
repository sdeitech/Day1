-- =====================================================================
-- Voice / text information extraction (intake agent)
-- =====================================================================
CREATE TABLE extraction_sessions (
    id                      BIGSERIAL PRIMARY KEY,
    owner_id                BIGINT       NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    schema_id               VARCHAR(50)  NOT NULL,
    title                   VARCHAR(200) NOT NULL,
    result                  JSONB        NOT NULL,
    document                JSONB        NOT NULL,
    extracted_count         INT          NOT NULL DEFAULT 0,
    inferred_count          INT          NOT NULL DEFAULT 0,
    missing_count           INT          NOT NULL DEFAULT 0,
    missing_required_count  INT          NOT NULL DEFAULT 0,
    complete                BOOLEAN      NOT NULL DEFAULT FALSE,
    revision                INT          NOT NULL DEFAULT 1,
    version                 BIGINT       NOT NULL DEFAULT 0,
    created_at              TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX ix_extraction_sessions_owner ON extraction_sessions (owner_id, schema_id, updated_at DESC);

CREATE TABLE extraction_inputs (
    id          BIGSERIAL PRIMARY KEY,
    session_id  BIGINT       NOT NULL REFERENCES extraction_sessions (id) ON DELETE CASCADE,
    seq         INT          NOT NULL,
    mode        VARCHAR(10)  NOT NULL CHECK (mode IN ('TEXT', 'VOICE')),
    content     TEXT         NOT NULL,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT ux_extraction_inputs_seq UNIQUE (session_id, seq)
);

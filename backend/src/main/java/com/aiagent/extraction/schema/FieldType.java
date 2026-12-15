package com.aiagent.extraction.schema;

/** Value types a schema field can hold. Lists are themselves keys; their items carry their own status. */
public enum FieldType {
    TEXT("text"),
    INTEGER("integer"),
    NUMBER("number"),
    BOOLEAN("boolean"),
    DATE("date, YYYY-MM-DD"),
    ENUM("enum"),
    EMAIL("email address"),
    PHONE("phone number, digits with optional leading +"),
    PINCODE("6-digit postal PIN code"),
    TEXT_LIST("list of text"),
    OBJECT_LIST("list of objects");

    private final String promptName;

    FieldType(String promptName) {
        this.promptName = promptName;
    }

    public String promptName() {
        return promptName;
    }

    public boolean isList() {
        return this == TEXT_LIST || this == OBJECT_LIST;
    }
}

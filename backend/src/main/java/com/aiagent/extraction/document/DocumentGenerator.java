package com.aiagent.extraction.document;

import com.aiagent.extraction.model.ExtractionResult;
import com.aiagent.extraction.model.ExtractionResult.FieldResult;
import com.aiagent.extraction.model.ExtractionResult.ItemResult;
import com.aiagent.extraction.model.FieldStatus;
import com.aiagent.extraction.model.GeneratedDocument;
import com.aiagent.extraction.model.GeneratedDocument.Line;
import com.aiagent.extraction.model.GeneratedDocument.Section;
import com.aiagent.extraction.schema.ExtractionSchema;
import com.aiagent.extraction.schema.FieldDef;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.util.*;

/**
 * Builds the human-readable note from verified fields only — no LLM involved, so the note can never contain a
 * finding that is not in the structured record. Inferred content is marked, missing content is stated as such.
 */
@Component
public class DocumentGenerator {

    static final String NOT_DOCUMENTED = "Not documented";

    public GeneratedDocument generate(ExtractionSchema schema, ExtractionResult result) {
        Map<String, FieldResult> f = new LinkedHashMap<>();
        result.fields().forEach(r -> f.put(r.key(), r));
        return "SOAP_NOTE".equals(schema.documentType()) ? soap(f) : summary(schema, f);
    }

    // ------------------------------------------------------------------ SOAP

    private GeneratedDocument soap(Map<String, FieldResult> f) {
        List<Section> sections = new ArrayList<>();

        sections.add(new Section("patient", "Patient", List.of(
                line("Name", f.get("patient_name")),
                line("Patient ID", f.get("patient_id")),
                line("Age", f.get("age"), v -> v + " years"),
                line("Sex", f.get("sex"), DocumentGenerator::capitalize))));

        List<Line> s = new ArrayList<>();
        s.add(line("Chief complaint", f.get("chief_complaint")));
        s.add(line("Duration", f.get("duration")));
        s.addAll(itemLines("History", f.get("history"), "No relevant history documented"));
        sections.add(new Section("S", "Subjective", s));

        sections.add(new Section("O", "Objective", List.of(bloodPressure(f))));

        sections.add(new Section("A", "Assessment", List.of(line("Diagnosis", f.get("diagnosis")))));

        List<Line> p = new ArrayList<>();
        p.addAll(medicationLines(f.get("medications")));
        p.addAll(itemLines("Investigation", f.get("investigations"), "No investigations documented"));
        p.add(line("Follow-up", f.get("follow_up_date")));
        sections.add(new Section("P", "Plan", p));

        return new GeneratedDocument("SOAP_NOTE", "SOAP note", sections, render("SOAP NOTE", sections));
    }

    private static Line bloodPressure(Map<String, FieldResult> f) {
        FieldResult sys = f.get("vitals.bp_systolic");
        FieldResult dia = f.get("vitals.bp_diastolic");
        List<String> keys = List.of(sys.key(), dia.key());
        if (sys.status() == FieldStatus.MISSING && dia.status() == FieldStatus.MISSING) {
            return new Line("Blood pressure", "Not recorded", FieldStatus.MISSING, keys);
        }
        String text = display(sys.value(), "—") + "/" + display(dia.value(), "—") + " mmHg";
        return new Line("Blood pressure", text, FieldStatus.weakest(sys.status(), dia.status()), keys);
    }

    private static List<Line> medicationLines(FieldResult meds) {
        if (meds.items().isEmpty()) {
            return List.of(new Line("Medications", "No medications documented", FieldStatus.MISSING,
                    List.of(meds.key())));
        }
        List<Line> lines = new ArrayList<>();
        for (int i = 0; i < meds.items().size(); i++) {
            ItemResult item = meds.items().get(i);
            Map<String, FieldResult> sub = new HashMap<>();
            item.fields().forEach(x -> sub.put(x.key().substring(x.key().lastIndexOf('.') + 1), x));
            String action = sub.get("action").value() == null ? null : capitalize(sub.get("action").value().toString());
            StringBuilder text = new StringBuilder();
            if (action != null) {
                text.append(action).append(' ');
            }
            text.append(display(sub.get("name").value(), "[name not documented]"))
                    .append(' ').append(display(sub.get("dose").value(), "[dose not documented]"))
                    .append(", ").append(display(sub.get("frequency").value(), "[frequency not documented]"));
            boolean requiredMissing = item.fields().stream()
                    .anyMatch(x -> x.required() && x.status() == FieldStatus.MISSING);
            FieldStatus status = requiredMissing ? FieldStatus.weakest(item.status(), FieldStatus.INFERRED)
                    : item.status();
            lines.add(new Line("Medication", text.toString(), status, List.of(meds.key() + "[" + (i + 1) + "]")));
        }
        return lines;
    }

    // ------------------------------------------------------------------ generic summary

    private GeneratedDocument summary(ExtractionSchema schema, Map<String, FieldResult> f) {
        Map<String, List<Line>> bySection = new LinkedHashMap<>();
        for (FieldDef def : schema.fields()) {
            FieldResult r = f.get(def.key());
            List<Line> lines = bySection.computeIfAbsent(def.section(), k -> new ArrayList<>());
            if (def.type().isList()) {
                lines.addAll(itemLines(def.label(), r, NOT_DOCUMENTED));
            } else {
                lines.add(line(def.label(), r));
            }
        }
        List<Section> sections = new ArrayList<>();
        bySection.forEach((heading, lines) -> sections.add(new Section(slug(heading), heading, lines)));
        String title = "SHIPMENT_SUMMARY".equals(schema.documentType()) ? "Shipment booking summary"
                : schema.name() + " summary";
        return new GeneratedDocument(schema.documentType(), title, sections,
                render(title.toUpperCase(Locale.ROOT), sections));
    }

    // ------------------------------------------------------------------ helpers

    private static Line line(String label, FieldResult r) {
        return line(label, r, v -> v);
    }

    private static Line line(String label, FieldResult r, java.util.function.UnaryOperator<String> format) {
        String text = r.value() == null ? NOT_DOCUMENTED : format.apply(display(r.value(), NOT_DOCUMENTED));
        return new Line(label, text, r.status(), List.of(r.key()));
    }

    private static List<Line> itemLines(String label, FieldResult list, String emptyText) {
        if (list.items().isEmpty()) {
            return List.of(new Line(label, emptyText, FieldStatus.MISSING, List.of(list.key())));
        }
        List<Line> lines = new ArrayList<>();
        for (int i = 0; i < list.items().size(); i++) {
            ItemResult item = list.items().get(i);
            lines.add(new Line(label, display(item.value(), NOT_DOCUMENTED), item.status(),
                    List.of(list.key() + "[" + (i + 1) + "]")));
        }
        return lines;
    }

    static String display(Object value, String fallback) {
        if (value == null) {
            return fallback;
        }
        if (value instanceof Boolean b) {
            return b ? "Yes" : "No";
        }
        if (value instanceof BigDecimal d) {
            return d.stripTrailingZeros().toPlainString();
        }
        return value.toString();
    }

    private static String capitalize(String s) {
        return s == null || s.isEmpty() ? s : Character.toUpperCase(s.charAt(0)) + s.substring(1);
    }

    private static String slug(String s) {
        return s.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "_").replaceAll("^_|_$", "");
    }

    /** Plain text: inferred lines are suffixed "(inferred)", missing ones "[missing]". */
    static String render(String title, List<Section> sections) {
        StringBuilder sb = new StringBuilder(title).append('\n');
        for (Section s : sections) {
            sb.append('\n').append(s.heading().toUpperCase(Locale.ROOT)).append('\n');
            for (Line l : s.lines()) {
                sb.append("- ").append(l.label()).append(": ").append(l.text());
                if (l.status() == FieldStatus.INFERRED) {
                    sb.append(" (inferred)");
                } else if (l.status() == FieldStatus.MISSING) {
                    sb.append(" [missing]");
                }
                sb.append('\n');
            }
        }
        sb.append("\n(inferred) = derived from the input, please verify. [missing] = not in the input.\n");
        return sb.toString();
    }
}

package com.aiagent.support;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.PostgreSQLContainer;

import java.util.Map;
import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Base for integration tests: one real PostgreSQL container shared by every test class (singleton pattern),
 * Flyway migrations applied, full Spring context with MockMvc.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@org.springframework.context.annotation.Import({ScriptedLlmClient.Config.class, StubTranscriptionClient.Config.class})
public abstract class IntegrationTest {

    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");

    static {
        POSTGRES.start();
    }

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired
    protected MockMvc mvc;
    @Autowired
    protected ObjectMapper json;
    @Autowired
    protected JdbcTemplate jdbc;

    protected String toJson(Object o) throws Exception {
        return json.writeValueAsString(o);
    }

    protected JsonNode body(org.springframework.test.web.servlet.ResultActions r) throws Exception {
        return json.readTree(r.andReturn().getResponse().getContentAsString());
    }

    /** Registers a fresh customer and returns its bearer token. */
    protected String registerCustomer() throws Exception {
        String email = "user-" + UUID.randomUUID() + "@example.com";
        var res = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(toJson(Map.of("email", email, "password", "Passw0rd!", "fullName", "Test User",
                                "phone", "+1 555 0100"))))
                .andExpect(status().isCreated());
        return "Bearer " + body(res).get("token").asText();
    }

    /** Registers a user, grants it the given role directly in the DB and logs in again. */
    protected String registerWithRole(String role) throws Exception {
        String email = role.toLowerCase() + "-" + UUID.randomUUID() + "@example.com";
        mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(toJson(Map.of("email", email, "password", "Passw0rd!", "fullName", "Staff User"))))
                .andExpect(status().isCreated());
        jdbc.update("insert into user_roles(user_id, role_id) select u.id, r.id from users u, roles r "
                + "where lower(u.email) = lower(?) and r.name = ?", email, role);
        var res = mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(toJson(Map.of("email", email, "password", "Passw0rd!"))));
        return "Bearer " + body(res).get("token").asText();
    }
}

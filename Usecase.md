Today's assignment is focused on **building one functional Agentic AI application using an LLM, tools, real-time data, interactive conversations, and an executable runtime environment.**

The template below is updated to reflect the actual training assignment rather than generic Agentic AI development requirements. It excludes Git creation and repository setup details.

# **Day 1 – Practical Agentic AI Development**

Assignment-specific brief

# DAY 1 – PRACTICAL AGENTIC AI DEVELOPMENT

## 1. Assignment Objective

Build a functional Agentic AI application that combines:

1. Large Language Model (LLM) as the intelligence layer.
2. Agent reasoning and decision-making.
3. External tools and API integrations.
4. Real-time data access.
5. Interactive user conversations.
6. Missing-information identification and collection.
7. Task execution through an appropriate runtime environment.

The objective is to demonstrate a working AI agent, not simply an LLM-powered chatbot.

## 2. Scope of Implementation

Implement ONE complete use case end-to-end.

Available use cases:

- Weather-Based Hotel Booking Agent.
- Interactive Clinic Appointment Agent.
- Florist Order Booking Agent.

The implementation must demonstrate the complete workflow, from the initial user request to verified task execution and final response.

## 3. Recommended Use Case

### Interactive Clinic Appointment Agent

**Objective:** Build an interactive AI agent that understands appointment requests, collects missing information, checks appointment availability, and completes an appointment workflow.

### Expected User Journey

Example:

User: I want to book a clinic appointment.

Agent: Which clinic would you prefer?

User: City Clinic.

Agent: Which doctor or specialization do you need?

User: General physician.

Agent: What date would you prefer?

User: Tomorrow.

Agent: What time would you prefer?

User: 10 AM.

Agent: I found an available appointment at City Clinic with a general physician. Would you like me to confirm the booking?

User: Yes.

Agent: Your appointment has been successfully booked.

The actual booking confirmation must be based on a successful response from the appointment service, not an LLM-generated assumption.

## 4. Core Functional Requirements

| Component                | Implementation Requirement                           |
| ------------------------ | ---------------------------------------------------- |
| Agent Creation           | Develop a functional AI agent                        |
| LLM Intelligence         | Integrate an LLM for understanding and reasoning     |
| Intent Recognition       | Identify appointment-related user requests           |
| Entity Extraction        | Extract clinic, doctor, date, and time               |
| Missing Information      | Identify incomplete appointment details              |
| Interactive Conversation | Ask contextual follow-up questions                   |
| Conversation State       | Maintain context across multiple turns               |
| Tool Integration         | Connect appointment and availability tools           |
| Real-Time Data           | Retrieve current clinic and appointment availability |
| Decision-Making          | Select appropriate next actions                      |
| Task Execution           | Execute appointment booking                          |
| Result Verification      | Validate the actual booking response                 |
| Response Generation      | Provide the final booking status                     |

## 5. LLM Intelligence Layer

Integrate an LLM as the agent's intelligence component.

Required capabilities:

- Natural Language Understanding.
- Intent classification.
- Entity extraction.
- Context-aware reasoning.
- Missing-information detection.
- Tool selection.
- Decision-making.
- Response generation.
- Handling ambiguous requests.
- Handling user corrections.

The LLM should determine what action is required rather than relying entirely on hardcoded conversation sequences.

## 6. Agent Architecture

Implement the following logical architecture:

User Input\
→ LLM Intelligence Layer\
→ Agent Reasoning and Planning\
→ Missing Information Detection\
→ Tool Selection\
→ External API / Service\
→ Result Validation\
→ Final Response

Additional components:

- Conversation state management.
- Tool execution control.
- Error handling.
- Human confirmation.
- Runtime environment.

Keep the architecture modular and avoid unnecessary complexity.

## 7. Framework Selection

Select one suitable framework based on the assignment and the existing project's programming language.

| Framework                 | Primary Application                    |
| ------------------------- | -------------------------------------- |
| LangChain                 | LLM and tool integration               |
| LangGraph                 | Stateful, multi-step agent workflows   |
| Claude Agent SDK          | Claude-based agent execution           |
| OpenAI Agents SDK         | Agents, tools, handoffs and guardrails |
| Microsoft Agent Framework | Agent and workflow orchestration       |
| Strands Agents            | Model-driven agent and tool execution  |
| CrewAI                    | Multi-agent orchestration              |
| Google ADK                | Agent development and orchestration    |

Framework selection must include a brief technical justification.

Do not combine multiple frameworks unless there is a clear architectural reason.

## 8. Tool and API Integration

The clinic agent should have appropriate tools.

Suggested tools:

1. `search_clinics`
   - Retrieve available clinics.
   - Filter by location or clinic name.
2. `get_doctors`
   - Retrieve doctors available at a selected clinic.
   - Filter by specialization.
3. `check_appointment_availability`
   - Retrieve available appointment slots.
   - Validate requested date and time.
4. `book_appointment`
   - Create an appointment after confirmation.
   - Return a booking reference and actual booking status.
5. `get_appointment_details`
   - Retrieve and verify the created appointment.

Tool requirements:

- Validate input parameters.
- Validate API responses.
- Handle timeouts and failures.
- Prevent duplicate bookings.
- Return structured results.
- Do not claim successful execution without service confirmation.

If a real clinic API is unavailable, implement a clearly identified mock appointment service for demonstration. Do not represent mock data as live production data.

## 9. Interactive Conversation and Missing Information

The agent must identify the information required before booking.

Suggested appointment parameters:

| Parameter               | Required                             |
| ----------------------- | ------------------------------------ |
| Clinic                  | Yes                                  |
| Doctor / Specialization | Yes                                  |
| Appointment Date        | Yes                                  |
| Appointment Time        | Yes                                  |
| Patient Name            | As required by booking service       |
| Contact Information     | As required by booking service       |
| Reason for Visit        | Optional, unless required by service |

Requirements:

- Ask only for missing information.
- Do not repeatedly ask for already supplied information.
- Retain previously collected information.
- Handle changes to previously provided details.
- Validate date and time.
- Handle unavailable appointment slots.
- Ask the user to select an alternative when necessary.

## 10. Conversation State Management

Maintain a structured appointment state.

Suggested state:

- `intent`
- `clinic`
- `doctor_specialization`
- `appointment_date`
- `appointment_time`
- `patient_details`
- `missing_fields`
- `availability_status`
- `booking_status`
- `booking_reference`
- `confirmation_status`

The agent should use this state to determine the next question or action.

Do not rely exclusively on the LLM's conversational history for critical booking information.

## 11. Human-in-the-Loop

Before booking:

1. Present the selected clinic.
2. Present the doctor or specialization.
3. Present the appointment date and time.
4. Confirm availability.
5. Ask the user for explicit approval.
6. Execute the booking only after approval.
7. Verify the booking result.

Cancellation, rejection, and unavailable-slot scenarios must be handled.

## 12. Runtime Environment

Establish an executable environment for the agent.

Requirements:

- Appropriate programming language and dependencies.
- LLM provider configuration.
- Secure API credential management.
- Tool execution environment.
- Conversation session management.
- Error handling.
- Application entry point.
- Clear execution instructions.

The solution must be runnable and demonstrable.

## 13. Security and Reliability

Implement:

- Secure API key management.
- Input validation.
- Tool permission controls.
- Protection against prompt injection.
- API timeout handling.
- Retry policies where appropriate.
- Duplicate-booking prevention.
- Safe error responses.
- Protection of patient information.
- Explicit approval before booking.

Use synthetic patient data for demonstrations unless an authorized environment is provided.

## 14. Code Quality and Optimization

The implementation must follow these standards:

- Modular architecture.
- Consistent coding conventions.
- Meaningful naming.
- Proper docstrings.
- Type hints where supported.
- Reusable functions.
- No unnecessary duplicated logic.
- No unused imports or variables.
- Proper exception handling.
- No hardcoded secrets.
- Efficient tool execution.
- Avoid unnecessary LLM calls.
- Avoid uncontrolled agent loops.

Measure and optimize execution performance where practical.

## 15. Testing Requirements

Test the following scenarios:

| Test Case                     | Expected Result                              |
| ----------------------------- | -------------------------------------------- |
| Complete appointment request  | Agent collects and processes all details     |
| Incomplete request            | Agent asks for missing information           |
| Missing clinic                | Agent asks for clinic preference             |
| Missing specialization        | Agent asks for specialization                |
| Missing date                  | Agent requests a date                        |
| Invalid date                  | Agent requests a valid date                  |
| Unavailable slot              | Agent suggests alternatives                  |
| User changes appointment time | Agent updates the appointment state          |
| User rejects confirmation     | Booking is not executed                      |
| API failure                   | Agent handles the failure correctly          |
| Successful booking            | Agent verifies and returns booking reference |
| Duplicate request             | Duplicate booking is prevented               |

## 16. Documentation

Provide:

1. README.md
2. Architecture Design.md
3. Framework Selection.md
4. Agent Workflow\.md
5. Tool and API Integration.md
6. Configuration and Runtime Setup.md
7. Test Cases and Results.md
8. Security Considerations.md
9. Known Limitations.md

Documentation must describe the implemented solution accurately.

## 17. Final Deliverables

- Functional clinic appointment agent.
- LLM integration.
- Selected agent framework.
- Agent architecture diagram.
- Interactive conversation workflow.
- Conversation state management.
- Appointment availability integration.
- Booking tool.
- Confirmation workflow.
- Result verification.
- Error handling.
- Executable runtime environment.
- Test cases and results.
- Technical documentation.
- End-to-end demonstration.

## 18. Acceptance Criteria

- Functional AI agent implemented.
- LLM successfully integrated.
- Agent understands appointment requests.
- Agent identifies missing information.
- Agent asks relevant follow-up questions.
- Conversation context is maintained.
- External tools are integrated.
- Availability is retrieved from the configured service.
- Appointment booking is executed only after confirmation.
- Booking result is verified.
- Failure scenarios are handled.
- Runtime environment works.
- Code is standardized and optimized.
- Tests are completed.
- Documentation is provided.
- End-to-end demonstration is successful.

## 19. Expected Demonstration

Demonstrate one complete appointment booking workflow:

1. Start the agent.
2. Submit an incomplete appointment request.
3. Demonstrate intent recognition.
4. Demonstrate missing-information detection.
5. Answer follow-up questions.
6. Demonstrate conversation state retention.
7. Retrieve clinic and doctor information.
8. Check real-time or clearly identified mock availability.
9. Request booking confirmation.
10. Execute the booking.
11. Verify the booking response.
12. Display the final appointment details.

## 20. Implementation Principle

The primary objective is to demonstrate the difference between a chatbot and an Agentic AI system.

A chatbot primarily responds to user messages.

An Agentic AI system must understand the objective, identify missing information, plan actions, select tools, execute tasks, validate results, and interact with the user when necessary.

The final implementation must demonstrate this complete lifecycle.

## **Recommended implementation architecture**

For this particular assignment, a **single stateful agent with modular tools** is sufficient. A multi-agent architecture would add unnecessary complexity.

**User Conversation**

Appointment request and follow-up answers

**LLM + Agent Runtime**

Intent · Reasoning · Planning · Tool selection

**Appointment State Manager**

Collected fields · Missing fields · Booking state

**Clinic Tools**

Clinics · Doctors

**Appointment Tools**

Availability · Booking

**Confirmation and Result Verification**

Approval · Execution · Booking reference

**Important:** The assignment permits any suitable framework. The actual selection should be made after inspecting the supplied repository, programming language, and existing dependencies. For this use case, LangGraph or OpenAI Agents SDK are reasonable candidates, but neither is mandatory.

The next implementation step is to inspect the supplied repository and determine the appropriate framework and runtime before designing the code.

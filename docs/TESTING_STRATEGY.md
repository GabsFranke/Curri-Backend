# Backend Testing Strategy

This document outlines the testing strategy for the TalentCV backend.

## Tools

*   **Testing Framework:** Jest
*   **Language:** TypeScript

## Test Types

*   **Unit Tests:** Focus on testing individual modules and functions in isolation.
*   **Integration Tests:** Test the interaction between different modules and services.
*   **End-to-End (E2E) Tests:** Test the complete application flow from the API endpoints.

## Coverage Goals

The following are initial test coverage goals. These may be revised as the project evolves.

*   **Unit Tests:** Aim for >= 80% code coverage for all new services and critical business logic.
*   **Integration Tests:** Ensure key integration points are covered, particularly those involving external services or database interactions.
*   **E2E Tests:** Cover critical user flows and API endpoints.

## Running Tests

Tests can be run using the following npm scripts:

*   `npm test`: Runs all unit and integration tests.
*   `npm run test:watch`: Runs tests in watch mode.
*   `npm run test:cov`: Runs tests and generates a coverage report.
*   `npm run test:e2e`: Runs end-to-end tests.

## Test Structure

*   Unit and integration tests for a specific module (e.g., `example.service.ts`) should be located in the same directory with the `.spec.ts` suffix (e.g., `example.service.spec.ts`).
*   E2E tests are located in the `test` directory at the root of the `backend` project.
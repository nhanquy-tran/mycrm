import { configure } from "@testing-library/react";

// The full suite runs every project in parallel; under that load jsdom renders take several times longer than alone.
configure({ asyncUtilTimeout: 5_000 });

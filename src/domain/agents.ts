import { parseLine } from "./text.ts";

export const MAX_AGENTS_PER_PROJECT = 10;
export const MAX_AGENT_NAME_LENGTH = 40;

export const parseAgentName = (raw: unknown) => parseLine(raw, MAX_AGENT_NAME_LENGTH);

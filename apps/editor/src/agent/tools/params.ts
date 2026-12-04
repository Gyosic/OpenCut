import type { ParamDefinition, ParamValues } from "@/params";
import { AgentToolError } from "../errors";

/**
 * Check agent-supplied values against param definitions (type, range,
 * options). Any problem rejects the whole call with INVALID_INPUT.
 */
export function validateParamValues({
	subject,
	definitions,
	values,
}: {
	subject: string;
	definitions: ParamDefinition[];
	values: ParamValues;
}): ParamValues {
	const problems: string[] = [];
	for (const [key, value] of Object.entries(values)) {
		const param = definitions.find((candidate) => candidate.key === key);
		if (!param) {
			problems.push(
				`unknown param "${key}" (allowed: ${definitions.map((candidate) => candidate.key).join(", ")})`,
			);
			continue;
		}
		if (param.type === "number") {
			if (typeof value !== "number" || !Number.isFinite(value))
				problems.push(`${key} must be a number`);
			else if (
				(param.min !== undefined && value < param.min) ||
				(param.max !== undefined && value > param.max)
			)
				problems.push(`${key} must be between ${param.min} and ${param.max}`);
		} else if (param.type === "boolean") {
			if (typeof value !== "boolean")
				problems.push(`${key} must be true or false`);
		} else if (param.type === "color") {
			if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value))
				problems.push(`${key} must be a #RRGGBB color`);
		} else if (param.type === "select") {
			if (!param.options.some((option) => option.value === value))
				problems.push(
					`${key} must be one of ${param.options.map((option) => option.value).join(", ")}`,
				);
		}
	}
	if (problems.length > 0)
		throw new AgentToolError({
			code: "INVALID_INPUT",
			message: `Invalid ${subject} params: ${problems.join("; ")}`,
		});
	return values;
}

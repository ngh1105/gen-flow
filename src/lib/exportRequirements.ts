import type { Edge, Node } from "@xyflow/react";

import {
  getFlowHealthReport,
  type BuilderRecommendation,
  type FlowHealthIssue,
} from "@/lib/flowHealth";
import {
  getPreviewScenario,
  getScenarioCaseValues,
  simulatePreviewScenario,
} from "@/lib/simulationPreview";
import type { NodeData } from "@/store/useFlowStore";

type RequirementId = "contract-name" | "url" | "prompt";

export interface ExportRequirement {
  id: RequirementId;
  label: string;
  required: boolean;
  done: boolean;
  message: string;
}

export interface BuilderIssue {
  id: string;
  label: string;
  message: string;
  severity: "error" | "warning" | "suggestion";
}

export interface ScenarioGateCase {
  caseId: string;
  caseLabel: string;
  status: "ready" | "review" | "blocked";
  exportBlocking: boolean;
  issueLabels: string[];
}

export interface BuilderStatus {
  requirements: ExportRequirement[];
  blockers: BuilderIssue[];
  warnings: BuilderIssue[];
  preview: {
    required: boolean;
    reviewed: boolean;
    blocked: boolean;
    message: string;
  };
  scenarioGate: {
    enforced: boolean;
    blocked: boolean;
    message: string;
    issues: BuilderIssue[];
    cases: ScenarioGateCase[];
  };
  health: {
    issues: FlowHealthIssue[];
    missingNodeTypes: string[];
    recommendedNodeTypes: string[];
    summary: string;
  };
  nextBestStep: BuilderRecommendation | null;
  readyToExport: boolean;
  summary: string;
}

function getScenarioGateStatus(params: {
  activeTemplateId: string;
  nodeData: NodeData;
  nodes: Node[];
  edges?: Edge[];
  enforced: boolean;
}): BuilderStatus["scenarioGate"] {
  if (!params.enforced) {
    return {
      enforced: false,
      blocked: false,
      message: "Scenario risk gate is optional in this workspace.",
      issues: [],
      cases: [],
    };
  }

  const scenario = getPreviewScenario({
    activeTemplateId: params.activeTemplateId,
    nodeData: params.nodeData,
    nodes: params.nodes,
    edges: params.edges,
  });
  const evaluatedCases = scenario.cases
    .filter((previewCase) => previewCase.id !== "happy-path")
    .map((previewCase) => {
      const result = simulatePreviewScenario({
        scenario,
        caseId: previewCase.id,
        values: getScenarioCaseValues(scenario, previewCase.id),
      });
      const blockingRiskLabels = result.activeRisks
        .filter((risk) => risk.blocksExport)
        .map((risk) => risk.label);
      const exportBlocking =
        result.status === "blocked" || blockingRiskLabels.length > 0;

      return {
        caseId: previewCase.id,
        caseLabel: previewCase.label,
        status: result.status,
        exportBlocking,
        issueLabels:
          blockingRiskLabels.length > 0
            ? blockingRiskLabels
            : result.status === "blocked"
              ? result.findings.slice(0, 1)
              : [],
      } satisfies ScenarioGateCase;
    });

  const issues: BuilderIssue[] = evaluatedCases
    .filter((previewCase) => previewCase.exportBlocking)
    .map((previewCase) => ({
      id: `scenario-gate-${previewCase.caseId}`,
      label: `${previewCase.caseLabel} risk gate`,
      message:
        previewCase.issueLabels.length > 0
          ? `${previewCase.caseLabel} still exposes critical trust issues: ${previewCase.issueLabels.join(", ")}.`
          : `${previewCase.caseLabel} is still blocked in Preview.`,
      severity: "error",
    }));

  return {
    enforced: true,
    blocked: issues.length > 0,
    message:
      issues.length > 0
        ? "Resolve critical Edge Case and Adversarial preview findings before export."
        : "Edge Case and Adversarial checks passed the export gate.",
    issues,
    cases: evaluatedCases,
  };
}

function requirementToIssue(requirement: ExportRequirement): BuilderIssue {
  return {
    id: requirement.id,
    label: requirement.label,
    message: requirement.message,
    severity: "error",
  };
}

function healthIssueToBuilderIssue(issue: FlowHealthIssue): BuilderIssue {
  return {
    id: issue.id,
    label: issue.title,
    message: issue.message,
    severity: issue.severity,
  };
}

function getRequirementRecommendation(
  requirement: ExportRequirement
): BuilderRecommendation {
  const focusTarget =
    requirement.id === "contract-name"
      ? "contract-name-input"
      : requirement.id === "url"
        ? "url-input"
        : "prompt-input";

  return {
    id: `focus-${requirement.id}`,
    label: `Complete ${requirement.label}`,
    description: requirement.message,
    actionType: "focus-input",
    severity: "error",
    target: focusTarget,
  };
}

export function getExportRequirements(
  nodeData: NodeData,
  nodes: Node[]
): ExportRequirement[] {
  const activeNodeTypes = new Set(nodes.map((node) => node.type ?? "unknown"));

  return [
    {
      id: "contract-name",
      label: "Contract name",
      required: true,
      done: nodeData.contractName.trim() !== "",
      message:
        "Add a contract name so GenFlow can generate the Python class and export filename.",
    },
    {
      id: "prompt",
      label: "Prompt",
      required: activeNodeTypes.has("llmPromptNode"),
      done: nodeData.prompt.trim() !== "",
      message:
        "LLM Prompt nodes need an instruction before GenFlow can export the contract.",
    },
    {
      id: "url",
      label: "URL",
      required:
        activeNodeTypes.has("webFetchNode") || activeNodeTypes.has("httpNode"),
      done: nodeData.url.trim() !== "",
      message:
        "Web Fetch and HTTP Request nodes need a source URL before GenFlow can export the contract.",
    },
  ];
}

export function getBuilderStatus(
  nodeData: NodeData,
  nodes: Node[],
  options: {
    activeTemplateId?: string;
    edges?: Edge[];
    enforcePreviewReview?: boolean;
    enforceScenarioRiskGate?: boolean;
    previewReviewed?: boolean;
  } = {}
): BuilderStatus {
  const requirements = getExportRequirements(nodeData, nodes);
  const blockers = requirements
    .filter((requirement) => requirement.required && !requirement.done)
    .map(requirementToIssue);
  const previewRequired =
    options.enforcePreviewReview === true &&
    (options.activeTemplateId ?? "custom-compose") !== "custom-compose";
  const previewReviewed = !previewRequired || options.previewReviewed === true;
  const previewBlocked = previewRequired && !previewReviewed;
  const scenarioGate = getScenarioGateStatus({
    activeTemplateId: options.activeTemplateId ?? "custom-compose",
    nodeData,
    nodes,
    edges: options.edges,
    enforced:
      options.enforceScenarioRiskGate ?? previewRequired,
  });
  const readyToExport =
    blockers.length === 0 && !previewBlocked && !scenarioGate.blocked;
  const healthReport = getFlowHealthReport({
    activeTemplateId: options.activeTemplateId ?? "custom-compose",
    nodeData,
    nodes,
    edges: options.edges,
  });
  const warnings = healthReport.issues.map(healthIssueToBuilderIssue);
  const nextBestStep =
    blockers.length > 0
      ? getRequirementRecommendation(
          requirements.find(
            (requirement) =>
              requirement.required && requirement.done === false
          )!
        )
      : healthReport.nextBestStep;

  return {
    requirements,
    blockers,
    warnings,
    preview: {
      required: previewRequired,
      reviewed: previewReviewed,
      blocked: previewBlocked,
      message: previewBlocked
        ? "Open Preview once for the current draft before exporting."
        : previewRequired
          ? "Preview reviewed for the current draft."
          : "Preview review is optional in this workspace.",
    },
    scenarioGate,
    health: {
      issues: healthReport.issues,
      missingNodeTypes: healthReport.missingNodeTypes,
      recommendedNodeTypes: healthReport.recommendedNodeTypes,
      summary: healthReport.summary,
    },
    nextBestStep,
    readyToExport,
    summary:
      blockers.length > 0
        ? `Missing ${blockers.map((item) => item.label).join(", ")}`
        : previewBlocked
          ? "Preview this draft before export"
        : scenarioGate.blocked
          ? "Resolve preview risks before export"
        : warnings.length > 0
          ? `Ready to export with ${warnings.length} flow warning${warnings.length > 1 ? "s" : ""}`
          : "Ready to export",
  };
}

export function isExportReady(requirements: ExportRequirement[]): boolean {
  return requirements.every(
    (requirement) => !requirement.required || requirement.done
  );
}

export function getMissingExportLabels(
  requirements: ExportRequirement[]
): string[] {
  return requirements
    .filter((requirement) => requirement.required && !requirement.done)
    .map((requirement) => requirement.label);
}

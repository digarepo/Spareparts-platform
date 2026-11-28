export interface ContractValidationDiagnostic {
  operation: string;
  correlationId?: string;
  issueCount: number;
  issuePaths: readonly string[];
}

export type ContractValidationReporter = (diagnostic: ContractValidationDiagnostic) => void;

const consoleContractValidationReporter: ContractValidationReporter = (diagnostic) => {
  console.warn('Admin API contract validation failed', diagnostic);
};

let activeContractValidationReporter = consoleContractValidationReporter;

export function setContractValidationReporter(reporter?: ContractValidationReporter): () => void {
  const previousReporter = activeContractValidationReporter;
  activeContractValidationReporter = reporter ?? consoleContractValidationReporter;

  return () => {
    activeContractValidationReporter = previousReporter;
  };
}

export function reportContractValidationDiagnostic(diagnostic: ContractValidationDiagnostic): void {
  try {
    activeContractValidationReporter(diagnostic);
  } catch {
    return;
  }
}

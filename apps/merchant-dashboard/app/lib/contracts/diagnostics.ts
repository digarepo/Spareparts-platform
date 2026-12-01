import { logMerchantTelemetry } from '../telemetry';

export interface ContractValidationDiagnostic {
  route: string;
  correlationId?: string;
}

export function reportContractValidationDiagnostic(diagnostic: ContractValidationDiagnostic): void {
  logMerchantTelemetry({
    feature: 'api-contract',
    action: 'response-validation-failed',
    route: diagnostic.route,
    correlationId: diagnostic.correlationId,
  });
}

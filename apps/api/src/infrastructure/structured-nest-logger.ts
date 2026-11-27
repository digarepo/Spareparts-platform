import type { LoggerService, LogLevel } from '@nestjs/common';
import { formatStructuredLog } from '@spareparts/observability';
import { getRequestContext } from './request-context';

type StructuredLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * Process-wide Nest logger that adds mandatory safe request context to every
 * framework/service log line. Formatting is non-authoritative and must never
 * throw into the execution path being logged.
 */
export class StructuredNestLogger implements LoggerService {
  log(message: unknown, ...optionalParams: unknown[]): void {
    this.write('info', message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.write('error', message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.write('warn', message, optionalParams);
  }

  debug?(message: unknown, ...optionalParams: unknown[]): void {
    this.write('debug', message, optionalParams);
  }

  verbose?(message: unknown, ...optionalParams: unknown[]): void {
    this.write('debug', message, optionalParams);
  }

  fatal?(message: unknown, ...optionalParams: unknown[]): void {
    this.write('error', message, optionalParams);
  }

  setLogLevels?(_levels: LogLevel[]): void {
    // Level filtering remains a Nest concern in this baseline implementation.
  }

  private write(level: StructuredLevel, message: unknown, optionalParams: unknown[]): void {
    try {
      const context = currentContextSafely();
      const loggerContext =
        typeof optionalParams.at(-1) === 'string' ? optionalParams.at(-1) : null;
      const details =
        loggerContext === null
          ? optionalParams
          : optionalParams.slice(0, -1).filter((v) => v !== undefined);
      const line = formatStructuredLog(
        level,
        typeof message === 'string' ? message : 'non_string_log_message',
        context,
        {
          logger_context: loggerContext,
          message_value: typeof message === 'string' ? undefined : message,
          details: details.length > 0 ? details : undefined,
        },
      );
      if (level === 'error') console.error(line);
      else if (level === 'warn') console.warn(line);
      else console.log(line);
    } catch {
      // Logging must never alter the behavior it describes.
    }
  }
}

function currentContextSafely() {
  try {
    return getRequestContext();
  } catch {
    return undefined;
  }
}

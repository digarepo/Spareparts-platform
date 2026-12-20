import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { withAuthContext, PrismaAuthContext } from './auth-context.extension';

/**
 * Extended Prisma client with auth context capabilities.
 *
 * @remarks
 * - Includes auth context methods
 * - Maintains all original Prisma functionality
 * - Used for type-safe service implementation
 */
interface ExtendedPrismaClient extends PrismaClient {
  $setAuthContext(context: PrismaAuthContext): void;
  $getAuthContext(): PrismaAuthContext | undefined;
}

/**
 * NestJS-managed Prisma client with RLS context support.
 *
 * @remarks
 * - Wraps PrismaClient with auth context capabilities
 * - Automatically sets database variables for RLS policies
 * - Ensures tenant isolation at database level
 * - Uses AsyncLocalStorage for request-scoped context
 */
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private prisma: PrismaClient;
  private prismaWithAuth!: ExtendedPrismaClient;

  constructor() {
    this.prisma = createPrismaClient(process.env.DATABASE_URL);
  }

  /**
   * Initializes the Prisma connection with auth context extension.
   */
  async onModuleInit(): Promise<void> {
    // Apply auth context extension
    this.prismaWithAuth = withAuthContext(this.prisma) as unknown as ExtendedPrismaClient;

    // Connect to database
    await this.prismaWithAuth.$connect();
  }

  /**
   * Closes Prisma connections when Nest shuts down.
   */
  async onModuleDestroy(): Promise<void> {
    await this.prismaWithAuth.$disconnect();
  }

  /**
   * Sets authentication context for subsequent operations.
   *
   * @param context - Authentication context containing user details
   *
   * @remarks
   * - Context is stored in AsyncLocalStorage for request isolation
   * - All subsequent queries will use this context for RLS
   * - Context automatically clears when request completes
   */
  setAuthContext(context: PrismaAuthContext): void {
    this.prismaWithAuth.$setAuthContext(context);
  }

  /**
   * Gets current authentication context.
   *
   * @returns Current auth context or undefined
   */
  getAuthContext(): PrismaAuthContext | undefined {
    return this.prismaWithAuth.$getAuthContext();
  }

  /**
   * Clean public accessor to the extended Prisma client.
   *
   * @returns Extended Prisma client with auth context capabilities
   *
   * @remarks
   * - Use: this.prisma.db.product.findMany()
   * - Zero maintenance when schema grows
   * - Full type safety and IDE auto-completion
   * - All auth context features preserved
   */
  get db(): ExtendedPrismaClient {
    return this.prismaWithAuth;
  }

  async checkConnectivity(): Promise<void> {
    await this.prisma.$queryRaw`SELECT 1`;
  }

  /**
   * Bounded, lazy connectivity probe executor for health checks.
   *
   * @remarks
   * Only `SELECT 1` with no parameters is permitted. This is deliberately NOT
   * a general-purpose raw query path: the executor reaches the base Prisma
   * client (no auth-context extension) because liveness probes legitimately
   * run outside any request authentication context, and bounding it to
   * `SELECT 1` means it can never become a bypass around application RLS.
   */
  get connectivityProbe(): {
    $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T>;
  } {
    return {
      $queryRawUnsafe: async <T,>(query: string, ...values: unknown[]): Promise<T> => {
        if (query.trim().toUpperCase() !== 'SELECT 1' || values.length > 0) {
          throw new Error('Connectivity probe is bounded to SELECT 1');
        }
        return (await this.prisma.$queryRawUnsafe(query)) as T;
      },
    };
  }
}

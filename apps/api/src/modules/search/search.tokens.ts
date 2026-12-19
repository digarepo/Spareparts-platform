/**
 * Injection tokens for provider-selected search infrastructure (DEP152-001).
 * Kept in a standalone module so consumers never import the NestJS module
 * file itself (circular-import safe).
 */
export const SEARCH_INFRASTRUCTURE_CONFIG = Symbol('search-infrastructure-config');
export const SEARCH_ADAPTER = Symbol('search-adapter');
export const SEARCH_PROVIDER = Symbol('search-provider');

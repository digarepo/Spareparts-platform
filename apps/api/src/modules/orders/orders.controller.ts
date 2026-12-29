import {
  Controller,
  Get,
  Param,
  Query,
  Body,
  Patch,
  Post,
  UseGuards,
  Request,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiQuery } from '@nestjs/swagger';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { CustomerContextGuard } from '../carts/customer-context.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { ActiveTenantGuard } from '../../auth/guards/active-tenant.guard';
import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';
import { CurrentRequest } from '../../http/decorators/tenant-context.decorator';
import { OrderService } from './services/order.service';
import { OrderResponseDto } from './dto/responses/order-response.dto';
import { ListOrdersResponseDto } from './dto/responses/list-orders-response.dto';
import { GetOrderQuery } from './dto/queries/get-order.query';
import { GetCustomerOrdersQuery } from './dto/queries/get-order.query';
import { GetTenantOrdersQuery } from './dto/queries/get-tenant-orders.query';
import type { AuthenticatedRequest } from '../../types/request.types';
import { TenantOrderTransitionDto } from './dto/requests/tenant-order-transition.dto';
import { getRequestContext } from '../../infrastructure/request-context';
import {
  RecordOrderCollectionRequestSchema,
  ReverseOrderCollectionRequestSchema,
  OrderCollectionResponseSchema,
  OrderCollectionLookupResponseSchema,
} from '@spareparts/contracts/checkout';

/**
 * Orders controller with customer and tenant-scoped order endpoints.
 *
 * @remarks
 * - **Scope:** Order retrieval and management endpoints
 * - **Authority:** Customer-owned orders with tenant isolation
 * - **Security:** Multi-tenant RLS enforcement, customer ownership verification
 * - **Standards:** RESTful design, comprehensive validation, audit logging
 *
 * Endpoints:
 * - GET /orders/:id - Customer order retrieval
 * - GET /orders - Customer order listing with pagination
 * - GET /tenant/orders/:id - Tenant order retrieval (staff scope)
 * - GET /tenant/orders - Tenant order listing (staff scope)
 *
 * Customer endpoints authenticate through {@link CustomerContextGuard}:
 * a customer cookie/bearer credential or a guest cart-session possession
 * token. Ownership is enforced per-customer in the query and again at RLS,
 * so a guest only ever sees the orders placed under its own synthetic
 * customer context.
 */
@ApiTags('orders')
@Controller('orders')
export class OrdersController {
  private readonly logger = new Logger(OrdersController.name);

  constructor(private readonly orderService: OrderService) {}

  /**
   * Retrieve a specific order by ID for the authenticated customer.
   *
   * @param id - Order identifier
   * @param query - Order query parameters
   * @param request - HTTP request with user context
   * @param tenantId - Tenant context from middleware
   * @returns Promise<OrderResponseDto> Order details
   */
  @Get(':id')
  @UseGuards(CustomerContextGuard, ScopesGuard)
  @Scopes('customer')
  @ApiOperation({
    summary: 'Get customer order',
    description: 'Retrieve a specific order for the authenticated customer',
  })
  @ApiParam({
    name: 'id',
    description: 'Order identifier',
    example: '01J2QZK1X7Y8Z9A2B3C4D5E6F7',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Order retrieved successfully',
    type: OrderResponseDto,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Order not found or access denied',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required',
  })
  async getOrder(
    @Param('id') id: string,
    @Query() query: GetOrderQuery,
    @Request() request: AuthenticatedRequest,
  ): Promise<OrderResponseDto> {
    const tenantId = request.user.tenantId as string;
    this.logger.log(`Retrieving order: ${id} for customer in tenant: ${tenantId}`);

    const customerId = request.user.sub;
    const getOrderQuery: GetOrderQuery = {
      orderId: id,
      customerId,
      tenantId,
    };

    const order = await this.orderService.getOrder(getOrderQuery);

    this.logger.log(`Successfully retrieved order: ${id}`);
    return order;
  }

  /**
   * List orders for the authenticated customer with pagination and filtering.
   *
   * @param query - Order listing parameters
   * @param request - HTTP request with user context
   * @param tenantId - Tenant context from middleware
   * @returns Promise<ListOrdersResponseDto> Paginated order list
   */
  @Get()
  @UseGuards(CustomerContextGuard, ScopesGuard)
  @Scopes('customer')
  @ApiOperation({
    summary: 'List customer orders',
    description: 'Retrieve paginated list of orders for the authenticated customer',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    description: 'Filter by order status',
    example: 'completed',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    description: 'Page number (1-based)',
    example: 1,
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Items per page (max 100)',
    example: 20,
  })
  @ApiQuery({
    name: 'dateFrom',
    required: false,
    description: 'Filter orders from date (ISO 8601)',
    example: '2024-01-01T00:00:00Z',
  })
  @ApiQuery({
    name: 'dateTo',
    required: false,
    description: 'Filter orders to date (ISO 8601)',
    example: '2024-12-31T23:59:59Z',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Orders retrieved successfully',
    type: ListOrdersResponseDto,
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required',
  })
  async getCustomerOrders(
    @Query() query: GetCustomerOrdersQuery,
    @Request() request: AuthenticatedRequest,
  ): Promise<ListOrdersResponseDto> {
    const tenantId = request.user.tenantId as string;
    this.logger.log(`Listing orders for customer in tenant: ${tenantId}`, {
      page: query.page,
      limit: query.limit,
      statuses: query.statuses,
    });

    const customerId = request.user.sub;
    const getOrdersQuery: GetCustomerOrdersQuery = {
      customerId,
      tenantId,
      page: query.page,
      limit: query.limit,
      statuses: query.statuses,
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
    };

    const orders = await this.orderService.getCustomerOrders(getOrdersQuery);

    this.logger.log(`Successfully retrieved ${orders.orders.length} orders for customer`);
    return orders;
  }

  /**
   * Retrieve a specific order by ID for tenant staff (tenant-scoped view).
   *
   * @param id - Order identifier
   * @param query - Order query parameters
   * @param tenantId - Tenant context from middleware
   * @returns Promise<OrderResponseDto> Order details (tenant-scoped)
   */
  @Get('tenant/orders/:id')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant')
  @RequiresPermission('view:orders')
  @ApiOperation({
    summary: 'Get tenant order',
    description: 'Retrieve a specific order for tenant staff with tenant-scoped view',
  })
  @ApiParam({
    name: 'id',
    description: 'Order identifier',
    example: '01J2QZK1X7Y8Z9A2B3C4D5E6F7',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Order retrieved successfully',
    type: OrderResponseDto,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Order not found in tenant',
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'Insufficient scope for tenant access',
  })
  async getTenantOrder(
    @Param('id') id: string,
    @Query() query: GetOrderQuery,
    @Request() request: AuthenticatedRequest,
  ) {
    const tenantId = request.user.tenantId as string;
    return this.orderService.getTenantOrder(id, tenantId, String(request.user.accountId));
  }

  /**
   * List orders for tenant staff with pagination and filtering.
   *
   * @param query - Order listing parameters
   * @param tenantId - Tenant context from middleware
   * @returns Promise<ListOrdersResponseDto> Paginated order list (tenant-scoped)
   */
  @Get('tenant/orders')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant')
  @RequiresPermission('view:orders')
  @ApiOperation({
    summary: 'List tenant orders',
    description: 'Retrieve paginated list of orders for tenant staff',
  })
  @ApiQuery({
    name: 'customerId',
    required: false,
    description: 'Filter by customer ID',
    example: 'customer_123',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    description: 'Filter by order status',
    example: 'completed',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    description: 'Page number (1-based)',
    example: 1,
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Items per page (max 100)',
    example: 20,
  })
  @ApiQuery({
    name: 'dateFrom',
    required: false,
    description: 'Filter orders from date (ISO 8601)',
    example: '2024-01-01T00:00:00Z',
  })
  @ApiQuery({
    name: 'dateTo',
    required: false,
    description: 'Filter orders to date (ISO 8601)',
    example: '2024-12-31T23:59:59Z',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Orders retrieved successfully',
    type: ListOrdersResponseDto,
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'Insufficient scope for tenant access',
  })
  async getTenantOrders(
    @Query() query: GetTenantOrdersQuery,
    @Request() request: AuthenticatedRequest,
  ) {
    const tenantId = request.user.tenantId as string;
    this.logger.log(`Listing tenant orders in tenant: ${tenantId}`, {
      page: query.page,
      limit: query.limit,
      statuses: query.statuses,
      customerId: query.customerId,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
    });

    return this.orderService.getTenantOrders(tenantId, {
      status: Array.isArray(query.statuses) ? query.statuses[0] : query.statuses,
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
      search: query.search,
      page: query.page,
      limit: query.limit,
      viewerAccountId: String(request.user.accountId),
    });
  }

  /** Executes a bounded tenant order transition with durable status-history audit evidence. */
  @Patch('tenant/orders/:id/status')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant')
  @RequiresPermission('act:orders')
  async transitionTenantOrder(
    @Param('id') id: string,
    @Body() body: TenantOrderTransitionDto,
    @Request() request: AuthenticatedRequest,
  ) {
    const tenantId = request.user.tenantId as string;
    const context = getRequestContext();
    return this.orderService.transitionTenantOrder(
      id,
      tenantId,
      body.targetStatus,
      body.reason,
      String(request.user.accountId),
      context.correlationId,
    );
  }

  /**
   * Records an explicit full cash collection for a cash-on-delivery order.
   * Merchant collection is distinct from online payment providers and from
   * platform settlement; no provider transaction is created. Replays are
   * idempotent and return the existing active collection.
   */
  @Post('tenant/orders/:id/collection')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant')
  @RequiresPermission('act:collections')
  @ApiOperation({
    summary: 'Record COD collection',
    description: 'Record an explicit full cash collection for a cash-on-delivery order obligation',
  })
  async recordOrderCollection(
    @Param('id') id: string,
    @Body() body: unknown,
    @Request() request: AuthenticatedRequest,
  ) {
    const tenantId = request.user.tenantId as string;
    const input = RecordOrderCollectionRequestSchema.parse(body ?? {});
    const result = await this.orderService.recordOrderCollection(
      id,
      tenantId,
      String(request.user.accountId),
      input,
    );
    const context = getRequestContext();
    return OrderCollectionResponseSchema.parse({
      collection: result.collection,
      alreadyRecorded: result.alreadyRecorded,
      correlationReference: context.correlationId,
    });
  }

  /**
   * Reverses an active collection as a governed correction. The original
   * record is preserved with reversal evidence; a mandatory reason is
   * recorded. Reversal never deletes financial evidence (Domain S).
   */
  @Post('tenant/orders/:id/collection/reverse')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant')
  @RequiresPermission('act:reverse-collections')
  @ApiOperation({
    summary: 'Reverse COD collection',
    description:
      'Reverse the active collection on an order as a governed, non-destructive correction',
  })
  async reverseOrderCollection(
    @Param('id') id: string,
    @Body() body: unknown,
    @Request() request: AuthenticatedRequest,
  ) {
    const tenantId = request.user.tenantId as string;
    const input = ReverseOrderCollectionRequestSchema.parse(body);
    const collection = await this.orderService.reverseOrderCollection(
      id,
      tenantId,
      String(request.user.accountId),
      input,
    );
    const context = getRequestContext();
    return OrderCollectionResponseSchema.parse({
      collection,
      alreadyRecorded: false,
      correlationReference: context.correlationId,
    });
  }

  /** Returns the latest collection state for a tenant-scoped order. */
  @Get('tenant/orders/:id/collection')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant')
  @RequiresPermission('view:collections')
  @ApiOperation({
    summary: 'Get COD collection state',
    description: 'Retrieve the latest cash collection record for an order',
  })
  async getTenantOrderCollection(
    @Param('id') id: string,
    @Request() request: AuthenticatedRequest,
  ) {
    const tenantId = request.user.tenantId as string;
    const { collection, history } = await this.orderService.getTenantOrderCollection(id, tenantId);
    return OrderCollectionLookupResponseSchema.parse({ collection, history });
  }
}

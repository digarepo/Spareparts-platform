import { z } from 'zod';

export const NotificationEventViewSchema = z.object({
  id: z.string().min(1),
  channel: z.string().min(1),
  template: z.string().min(1),
  status: z.string().min(1),
  correlationId: z.string().nullable().optional(),
  createdAt: z.string().min(1),
});
export type NotificationEventView = z.infer<typeof NotificationEventViewSchema>;

export const NotificationListViewSchema = z.object({
  notifications: z.array(NotificationEventViewSchema),
});
export type NotificationListView = z.infer<typeof NotificationListViewSchema>;

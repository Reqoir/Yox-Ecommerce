/**
 * @file order.repository.interface.ts
 * @layer Domain › Repositories
 */

import { Order } from '../entities/order.entity';

export interface IOrderRepository {
  save(order: Order): Promise<Order>;
  findById(id: string): Promise<Order | null>;
  findByOrderNumber(orderNumber: string): Promise<Order | null>;
  findByUserId(userId: string, query?: any): Promise<{ data: Order[]; total: number }>;
  findAllOrders(query?: any): Promise<{ data: Order[]; total: number }>;
  delete(id: string): Promise<boolean>;
  atomicMarkPaid?(orderId: string, paymentId: string, confirmedAt?: Date): Promise<Order | null>;
  atomicMarkPaymentFailed?(orderId: string, reason: string, userId?: string): Promise<Order | null>;
  atomicCancelOrder?(
    orderId: string,
    params: { reason: string; bankDetails?: any; isAdmin?: boolean }
  ): Promise<Order | null>;
  atomicReserveRefundAmount?(
    orderId: string,
    amount: number,
    meta?: { reservationKey?: string; returnId?: string | null; fencingToken?: string; leaseTtlMs?: number }
  ): Promise<boolean>;
  atomicConfirmRefundReservation?(
    orderId: string,
    reservationKey: string,
    fencingToken: string
  ): Promise<boolean>;
  atomicReleaseRefundReservation?(orderId: string, amount: number, reservationKey?: string): Promise<void>;
  atomicCompleteRefundReservation?(orderId: string, amount: number, reservationKey?: string): Promise<boolean>;
  reconcileOrphanedRefundReservations?(
    orderId: string,
    options?: { orphanTtlMs?: number }
  ): Promise<{ recoveredCount: number; recoveredAmount: number }>;
}

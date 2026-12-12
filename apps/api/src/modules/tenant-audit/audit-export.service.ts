import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import PDFDocument from 'pdfkit';

import type { TenantAuditDetail } from '@spareparts/contracts';

/**
 * Renders tenant audit evidence as a locked A4 PDF document.
 *
 * @remarks
 * - **Integrity posture:** the document is AES-256 encrypted with a random,
 *   never-stored owner password. The empty user password means anyone can
 *   open and print the file, but the PDF permission flags deny modification,
 *   copying, annotation, and form filling. Content is flattened static text
 *   with no interactive form fields. As with all PDF permission models this
 *   is a strong deterrent rather than a cryptographic guarantee; the
 *   authoritative evidence remains the immutable audit row, resolvable by
 *   the printed event reference.
 * - **Truthfulness:** every rendered value comes from the same contract-
 *   parsed detail the JSON endpoint returns. Nothing is invented.
 */
@Injectable()
export class AuditExportService {
  /** Renders one audit event detail into a locked A4 PDF buffer. */
  async renderEventPdf(event: TenantAuditDetail, input: { tenantName: string }): Promise<Buffer> {
    const doc = new PDFDocument({
      size: 'A4',
      pdfVersion: '1.7ext3',
      userPassword: '',
      ownerPassword: randomBytes(32).toString('hex'),
      permissions: {
        modifying: false,
        copying: false,
        annotating: false,
        fillingForms: false,
        contentAccessibility: true,
        documentAssembly: false,
        printing: 'highResolution',
      },
      info: {
        Title: `Audit evidence ${event.ref}`,
        Author: 'Spareparts platform',
        Subject: 'Tenant audit evidence record',
        Keywords: 'audit,evidence,immutable',
      },
      margin: 56,
    });

    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve) => {
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
    });

    renderDocument(doc, event, input.tenantName);
    doc.end();
    return done;
  }
}

function renderDocument(
  doc: PDFKit.PDFDocument,
  event: TenantAuditDetail,
  tenantName: string,
): void {
  const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

  doc.fontSize(16).font('Helvetica-Bold').text('Audit evidence record', { align: 'left' });
  doc.moveDown(0.25);
  doc.fontSize(9).font('Helvetica').fillColor('#444444').text(`Merchant store: ${tenantName}`);
  doc.text(`Generated at: ${new Date().toISOString()}`);
  doc.text(
    'This document is a read-only rendering of immutable audit evidence. The authoritative record is the audit row identified by the event reference below.',
  );
  doc.moveDown(0.6);
  doc
    .moveTo(doc.page.margins.left, doc.y)
    .lineTo(doc.page.margins.left + pageWidth, doc.y)
    .strokeColor('#999999')
    .lineWidth(0.5)
    .stroke();
  doc.moveDown(0.6);

  section(doc, 'What happened');
  field(doc, 'Action', event.action);
  field(doc, 'Outcome', event.outcome);
  field(doc, 'Domain', event.source);
  field(doc, 'Recorded at', event.createdAt);

  section(doc, 'Actor and authority');
  field(doc, 'Actor account', event.actorAccountId ?? 'System');
  field(doc, 'Actor type', event.actorType);

  section(doc, 'Target entity');
  field(doc, 'Entity type', event.entityType);
  field(doc, 'Entity reference', event.entityId ?? 'Not recorded');

  section(doc, 'Intent and reasoning');
  field(doc, 'Intent', event.intent ?? 'Not recorded');
  field(doc, 'Reason', event.reason ?? 'Not recorded');
  if (event.failureReason) field(doc, 'Failure reason', event.failureReason);

  section(doc, 'Recorded change evidence');
  const entries = Object.entries(event.detail);
  if (entries.length === 0) {
    field(doc, 'Detail', 'No additional detail recorded');
  } else {
    for (const [key, value] of entries) {
      field(doc, humanize(key), printable(value));
    }
  }

  section(doc, 'Traceability');
  field(doc, 'Event reference', event.ref);
  field(doc, 'Correlation ID', event.correlationId ?? 'Not recorded');

  doc.moveDown(1);
  doc
    .fontSize(8)
    .fillColor('#666666')
    .font('Helvetica')
    .text(
      'Integrity note: this PDF is encrypted and permission-locked against modification, copying, and annotation. ' +
        'If any value in this document is disputed, the immutable audit row resolvable by the event reference is authoritative.',
      { width: pageWidth },
    );
}

function section(doc: PDFKit.PDFDocument, title: string): void {
  if (doc.y > doc.page.height - doc.page.margins.bottom - 72) {
    doc.addPage();
  }
  doc.moveDown(0.5);
  doc.fontSize(11).font('Helvetica-Bold').fillColor('#000000').text(title);
  doc.moveDown(0.15);
  doc
    .moveTo(doc.page.margins.left, doc.y)
    .lineTo(doc.page.width - doc.page.margins.right, doc.y)
    .strokeColor('#cccccc')
    .lineWidth(0.5)
    .stroke();
  doc.moveDown(0.25);
}

function field(doc: PDFKit.PDFDocument, label: string, value: string): void {
  if (doc.y > doc.page.height - doc.page.margins.bottom - 40) {
    doc.addPage();
  }
  const x = doc.page.margins.left;
  const y = doc.y;
  doc
    .fontSize(8)
    .font('Helvetica-Bold')
    .fillColor('#555555')
    .text(label.toUpperCase(), x, y, { width: 150 });
  doc
    .fontSize(10)
    .font('Helvetica')
    .fillColor('#000000')
    .text(value, x + 160, y, {
      width: doc.page.width - doc.page.margins.right - x - 160,
    });
  doc.moveDown(0.35);
  doc.y = Math.max(doc.y, y + 14);
}

function humanize(key: string): string {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
}

function printable(value: unknown): string {
  if (value === null || value === undefined) return 'Not recorded';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

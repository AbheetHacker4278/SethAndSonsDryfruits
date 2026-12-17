import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { isSuratCity, parseWeightGrams } from '../../shared/catalogSeed.ts';

export interface ReportTableData {
  title: string;
  subtitle: string;
  columns: Array<{ header: string; key: string; width?: number }>;
  rows: Array<Record<string, string | number>>;
  summary?: Array<{ label: string; value: string | number }>;
}

export async function generateExcelBuffer(report: ReportTableData): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Seth And Sons DryFruits';
  wb.created = new Date();

  const sheet = wb.addWorksheet(report.title.slice(0, 31));
  sheet.addRow([report.title]);
  sheet.addRow([report.subtitle]);
  sheet.addRow([]);

  sheet.columns = report.columns.map(c => ({
    header: c.header,
    key: c.key,
    width: c.width || 20,
  }));

  const headerRow = sheet.getRow(4);
  headerRow.values = report.columns.map(c => c.header);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF183D32' },
  };

  for (const r of report.rows) {
    sheet.addRow(report.columns.map(c => r[c.key] ?? ''));
  }

  if (report.summary && report.summary.length > 0) {
    sheet.addRow([]);
    for (const s of report.summary) {
      const row = sheet.addRow([s.label, s.value]);
      row.font = { bold: true };
    }
  }

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export function generateCsvString(report: ReportTableData): string {
  const esc = (val: unknown) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const lines = [
    report.columns.map(c => esc(c.header)).join(','),
    ...report.rows.map(r => report.columns.map(c => esc(r[c.key] ?? '')).join(',')),
  ];
  return lines.join('\r\n');
}

export function generatePdfBuffer(report: ReportTableData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header
    doc.rect(0, 0, doc.page.width, 78).fill('#183D32');
    doc.fillColor('#C8A96B').fontSize(18).text('Seth And Sons DryFruits', 40, 22);
    doc.fillColor('#F8F6F0').fontSize(11).text(report.title, 40, 46);

    doc.fillColor('#252923').fontSize(9).text(report.subtitle, 40, 92);
    doc.moveDown(1);

    // Summary block
    if (report.summary && report.summary.length > 0) {
      let y = 112;
      doc.fontSize(10).fillColor('#183D32').text('Summary Metrics', 40, y);
      y += 16;
      doc.fontSize(9).fillColor('#252923');
      for (const s of report.summary) {
        doc.text(`${s.label}: ${s.value}`, 48, y);
        y += 14;
      }
      doc.y = y + 10;
    } else {
      doc.y = 115;
    }

    // Table headers
    const startX = 40;
    const availWidth = doc.page.width - 80;
    const colWidth = availWidth / Math.max(1, report.columns.length);

    const drawHeader = (yPos: number) => {
      doc.rect(startX, yPos, availWidth, 20).fill('#183D32');
      doc.fillColor('#FFFFFF').fontSize(8);
      report.columns.forEach((col, i) => {
        doc.text(col.header, startX + i * colWidth + 4, yPos + 6, {
          width: colWidth - 8,
          ellipsis: true,
        });
      });
    };

    let y = doc.y;
    drawHeader(y);
    y += 24;

    doc.fontSize(8).fillColor('#252923');
    for (const row of report.rows.slice(0, 250)) {
      if (y > doc.page.height - 60) {
        doc.addPage();
        y = 40;
        drawHeader(y);
        y += 24;
        doc.fontSize(8).fillColor('#252923');
      }
      report.columns.forEach((col, i) => {
        doc.text(String(row[col.key] ?? ''), startX + i * colWidth + 4, y, {
          width: colWidth - 8,
          ellipsis: true,
        });
      });
      y += 18;
      doc.moveTo(startX, y - 3).lineTo(startX + availWidth, y - 3).strokeColor('#E9E4D9').stroke();
    }

    doc.end();
  });
}

export function calculateItemRatePerKg(item: {
  unitPrice: number;
  weightLabel?: string | null;
  unit?: string | null;
  stockQuantity?: number | null;
  quantity?: number;
}): { ratePerKg: number; rateText: string } {
  const unitPrice = Number(item.unitPrice || 0);
  const qty = Math.max(1, Number(item.quantity || 1));
  const unit = (item.unit || 'kg').toLowerCase();
  const label = item.weightLabel ? String(item.weightLabel).trim() : '';

  // 1. Check weight variant / label
  if (label) {
    const grams = parseWeightGrams(label);
    if (grams && grams > 0) {
      if (unit === 'ml' || /\b(?:ml|l|liter|liters|litre|litres)\b/i.test(label)) {
        const liters = grams / 1000;
        const ratePerLiter = Math.round(unitPrice / liters);
        return {
          ratePerKg: ratePerLiter,
          rateText: `Rs. ${ratePerLiter.toLocaleString('en-IN')} / L`,
        };
      }
      const packKg = grams / 1000;
      const ratePerKg = Math.round(unitPrice / packKg);
      return {
        ratePerKg,
        rateText: `Rs. ${ratePerKg.toLocaleString('en-IN')} / kg`,
      };
    }
  }

  // 2. Check stockQuantity base kg units
  if (typeof item.stockQuantity === 'number' && item.stockQuantity > 0) {
    const packKg = item.stockQuantity / qty;
    if (packKg > 0) {
      const ratePerKg = Math.round(unitPrice / packKg);
      return {
        ratePerKg,
        rateText: `Rs. ${ratePerKg.toLocaleString('en-IN')} / kg`,
      };
    }
  }

  // 3. Fallbacks based on item base unit
  if (unit === 'gram' || unit === 'g') {
    const ratePerKg = Math.round(unitPrice * 1000);
    return {
      ratePerKg,
      rateText: `Rs. ${ratePerKg.toLocaleString('en-IN')} / kg`,
    };
  }
  if (unit === 'ml') {
    const ratePerLiter = Math.round(unitPrice * 10);
    return {
      ratePerKg: ratePerLiter,
      rateText: `Rs. ${ratePerLiter.toLocaleString('en-IN')} / L`,
    };
  }
  if (unit === 'piece' || unit === 'pc') {
    return {
      ratePerKg: unitPrice,
      rateText: `Rs. ${unitPrice.toLocaleString('en-IN')} / pc`,
    };
  }

  return {
    ratePerKg: unitPrice,
    rateText: `Rs. ${unitPrice.toLocaleString('en-IN')} / kg`,
  };
}

export const calculateItemRate = calculateItemRatePerKg;

export function generateOrderInvoicePdf(params: {
  businessName: string;
  businessAddress: string;
  gstin?: string;
  contactNumber: string;
  businessEmail: string;
  invoiceNumber: string;
  orderNumber: string;
  orderDate: string;
  paymentMethod: string;
  paymentStatus: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  customerCity?: string;
  isSuratCustomer?: boolean;
  items: Array<{
    productName: string;
    quantity: number;
    unit: string;
    weightLabel?: string | null;
    unitPrice: number;
    subtotal: number;
    stockQuantity?: number | null;
  }>;
  subtotal: number;
  discountAmount: number;
  couponCode: string | null;
  shippingCharge: number;
  taxAmount: number;
  totalAmount: number;
  billUpdatedAt?: string | null;
  billUpdateNote?: string | null;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 45, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', c => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Emerald Banner
    doc.rect(0, 0, doc.page.width, 96).fill('#183D32');
    doc.fillColor('#C8A96B').fontSize(20).text(params.businessName, 45, 24);
    doc.fillColor('#F8F6F0').fontSize(9).text(params.businessAddress, 45, 50);
    doc.text(`Tel: ${params.contactNumber}  |  ${params.businessEmail}`, 45, 65);

    doc.fillColor('#183D32').fontSize(15).text('TAX INVOICE', 45, 114);
    doc.fillColor('#252923').fontSize(10);
    doc.text(`Invoice No: ${params.invoiceNumber}`, 45, 138);
    doc.text(`Order ID: ${params.orderNumber}`, 45, 154);
    doc.text(`Order Date: ${new Date(params.orderDate).toLocaleDateString('en-IN')}`, 45, 170);
    doc.text(`Payment: ${params.paymentMethod} (${params.paymentStatus.toUpperCase()})`, 45, 186);
    if (params.billUpdatedAt) {
      const revDateStr = new Date(params.billUpdatedAt).toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
      doc
        .fillColor('#245746')
        .fontSize(8.5)
        .text(
          `Revised Invoice: ${revDateStr}${params.billUpdateNote ? ` • ${params.billUpdateNote}` : ''}`,
          45,
          202,
          { width: 270 }
        );
    }

    doc.fillColor('#183D32').fontSize(11).text('Bill & Ship To:', 330, 138);
    doc.fillColor('#252923').fontSize(10);
    doc.text(params.customerName, 330, 154);
    doc.text(params.customerPhone, 330, 170);
    doc.text(params.customerAddress, 330, 186, { width: 220 });

    // Table header
    let y = params.billUpdatedAt ? 248 : 238;
    doc.rect(45, y, 505, 22).fill('#183D32');
    doc.fillColor('#FFFFFF').fontSize(9);
    doc.text('Product', 52, y + 7);
    doc.text('Qty', 280, y + 7);
    doc.text('Rate (INR)', 355, y + 7);
    doc.text('Amount (INR)', 455, y + 7);
    y += 28;

    doc.fillColor('#252923').fontSize(9);
    for (const item of params.items) {
      const qtyText = item.weightLabel
        ? `${item.quantity} x ${item.weightLabel}`
        : `${item.quantity} ${item.unit === 'gram' ? 'g' : item.unit === 'ml' ? 'ml' : item.unit === 'piece' ? 'pc' : 'kg'}`;
      const { rateText } = calculateItemRate(item);
      const actualAmount =
        typeof item.subtotal === 'number' && item.subtotal > 0
          ? item.subtotal
          : Math.round((item.unitPrice || 0) * (item.quantity || 1));

      doc.text(item.productName, 52, y, { width: 215 });
      doc.text(qtyText, 280, y);
      doc.text(rateText, 355, y);
      doc.text(`Rs. ${actualAmount.toLocaleString('en-IN')}`, 455, y);
      y += 22;
      doc.moveTo(45, y - 5).lineTo(550, y - 5).strokeColor('#E9E4D9').stroke();
    }

    y += 12;
    const summaryX = 340;
    doc.fontSize(10);
    doc.text('Subtotal:', summaryX, y);
    doc.text(`Rs. ${params.subtotal.toLocaleString('en-IN')}`, 455, y);
    y += 16;

    if (params.discountAmount > 0) {
      doc.text(`Discount${params.couponCode ? ` (${params.couponCode})` : ''}:`, summaryX, y);
      doc.text(`-Rs. ${params.discountAmount.toLocaleString('en-IN')}`, 455, y);
      y += 16;
    }

    const isSurat =
      typeof params.isSuratCustomer === 'boolean'
        ? params.isSuratCustomer
        : isSuratCity(params.customerCity);

    if (!(isSurat && params.shippingCharge <= 0)) {
      doc.text('Shipping:', summaryX, y);
      doc.text(
        params.shippingCharge > 0 ? `Rs. ${params.shippingCharge.toLocaleString('en-IN')}` : 'Complimentary',
        455,
        y
      );
      y += 16;
    }

    if (params.taxAmount > 0) {
      doc.text('GST:', summaryX, y);
      doc.text(`Rs. ${params.taxAmount.toLocaleString('en-IN')}`, 455, y);
      y += 16;
    }

    y += 4;

    doc.rect(summaryX - 8, y - 4, 218, 24).fill('#F8F6F0');
    doc.fillColor('#183D32').fontSize(12).text('Grand Total:', summaryX, y + 2);
    doc.text(`Rs. ${params.totalAmount.toLocaleString('en-IN')}`, 455, y + 2);

    doc.fillColor('#888B83').fontSize(8).text(
      'Thank you for choosing Seth And Sons DryFruits — A Legacy of Quality & Taste.',
      45,
      doc.page.height - 60,
      { align: 'center', width: 505 }
    );

    doc.end();
  });
}

export async function generateHydratedOrderInvoicePdf(
  hydrated: Record<string, any>,
  biz: {
    businessName: string;
    businessAddress: string;
    gstin?: string;
    contactNumber: string;
    businessEmail: string;
    invoicePrefix: string;
  }
): Promise<Buffer> {
  const addr = hydrated.deliveryAddressObj || {};
  const customerAddrStr = [addr.deliveryAddress, addr.city, addr.state, addr.pincode]
    .filter(Boolean)
    .join(', ');
  const isSuratOrder =
    isSuratCity(addr.city) ||
    isSuratCity(hydrated.shippingCity) ||
    (!addr.city &&
      (/\bsurat\b/i.test(String(addr.deliveryAddress || '')) ||
        /^395\d{3}$/.test(String(addr.pincode || '').trim())));

  return generateOrderInvoicePdf({
    businessName: biz.businessName,
    businessAddress: biz.businessAddress,
    gstin: biz.gstin,
    contactNumber: biz.contactNumber,
    businessEmail: biz.businessEmail,
    invoiceNumber: `${biz.invoicePrefix}-${hydrated.orderNumber}`,
    orderNumber: hydrated.orderNumber,
    orderDate: hydrated.createdAt,
    paymentMethod: hydrated.paymentMethod,
    paymentStatus: hydrated.paymentStatus,
    customerName: addr.fullName || hydrated.customerObj?.name || 'Patron',
    customerPhone: addr.mobileNumber || hydrated.customerObj?.phone || '',
    customerAddress: customerAddrStr,
    customerCity: String(addr.city || hydrated.shippingCity || ''),
    isSuratCustomer: isSuratOrder,
    items: hydrated.items || [],
    subtotal: Number(hydrated.subtotal || 0),
    discountAmount: Number(hydrated.discountAmount || 0),
    couponCode: hydrated.couponCode || null,
    shippingCharge: Number(hydrated.shippingCharge || 0),
    taxAmount: Number(hydrated.taxAmount || 0),
    totalAmount: Number(hydrated.totalAmount || 0),
    billUpdatedAt: hydrated.billUpdatedAt ? String(hydrated.billUpdatedAt) : null,
    billUpdateNote: hydrated.billUpdateNote ? String(hydrated.billUpdateNote) : null,
  });
}


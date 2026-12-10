import React from 'react';
import type { InvoiceRecord } from '../types/estate';
import {
  buildDefaultWaterReference,
  formatFullMonthYearLabel,
  formatINR,
  formatShortPaymentDate,
  formatUnitEbDisplay,
  getInvoiceBreakdown,
} from '../utils/billingEngine';

interface InvoiceImageTemplateProps {
  invoice: InvoiceRecord;
  ebAccountFallback?: string;
  ebAccountNumberFallback?: string;
  waterRr1Fallback?: string;
  waterRr2Fallback?: string;
}

const FONT_STACK = 'Arial, Helvetica, sans-serif';

const CELL_BASE: React.CSSProperties = {
  border: '1px solid #000000',
  padding: '7px 9px',
  textAlign: 'center',
  verticalAlign: 'middle',
  fontFamily: FONT_STACK,
  fontSize: '13px',
  lineHeight: '1.35',
  color: '#000000',
  backgroundColor: '#FFFFFF',
  boxSizing: 'border-box',
};

const AMOUNT_CELL: React.CSSProperties = {
  ...CELL_BASE,
  whiteSpace: 'nowrap',
};

export const InvoiceImageTemplate: React.FC<InvoiceImageTemplateProps> = ({
  invoice,
  ebAccountFallback = '',
  ebAccountNumberFallback = '',
  waterRr1Fallback = '',
  waterRr2Fallback = '',
}) => {
  const floorAndUnit = `${invoice.floor || ''} ${invoice.unit_type || ''}`.trim() || invoice.unit_name;
  const monthHeader = formatFullMonthYearLabel(invoice.billing_month);

  const {
    rent: rentAmount,
    water: waterAmount,
    cleaning: cleaningAmount,
    motor: motorBill,
    others: othersAmount,
    lastMonthBalance,
    totalAmount,
    paidAmount,
    pendingBalance,
    eb: ebBillAmount,
    paidDateLabel,
    paymentHistory,
  } = getInvoiceBreakdown(invoice);

  const waterRef =
    invoice.water_reference !== undefined && invoice.water_reference.trim() !== ''
      ? invoice.water_reference.trim()
      : buildDefaultWaterReference({
          waterRr1: waterRr1Fallback,
          waterRr2: waterRr2Fallback,
          prev1: invoice.water_prev_1,
          curr1: invoice.water_curr_1,
          prev2: invoice.water_prev_2,
          curr2: invoice.water_curr_2,
        });

  const unitEbDisplay = formatUnitEbDisplay(
    ebAccountFallback,
    ebAccountNumberFallback
  );
  const kebAccId =
    unitEbDisplay !== 'N/A'
      ? unitEbDisplay
      : (invoice.keb_account_id || '').trim();

  return (
    <div
      style={{
        width: '400px',
        maxWidth: '100%',
        overflow: 'visible',
        backgroundColor: '#FFFFFF',
        color: '#000000',
        fontFamily: FONT_STACK,
        margin: 0,
        padding: 0,
        boxSizing: 'border-box',
      }}
    >
      <table
        style={{
          width: '100%',
          borderCollapse: 'collapse',
          tableLayout: 'fixed',
          border: '1px solid #000000',
          backgroundColor: '#FFFFFF',
          fontFamily: FONT_STACK,
        }}
      >
        <colgroup>
          <col style={{ width: '70%' }} />
          <col style={{ width: '30%' }} />
        </colgroup>
        <tbody>
          {/* Row 1: Tenant Name + Floor & Unit Type */}
          <tr>
            <td
              colSpan={2}
              style={{
                ...CELL_BASE,
                backgroundColor: '#FFFF00',
                fontWeight: 700,
                fontSize: '14px',
              }}
            >
              {invoice.tenant_name} &nbsp; {floorAndUnit}
            </td>
          </tr>

          {/* Row 2: Billing Month & Year */}
          <tr>
            <td
              colSpan={2}
              style={{
                ...CELL_BASE,
                backgroundColor: '#FFFF00',
                fontWeight: 700,
                fontSize: '13px',
              }}
            >
              {monthHeader}
            </td>
          </tr>

          {/* Row 3: Rent */}
          <tr>
            <td style={CELL_BASE}>Rent</td>
            <td style={{ ...AMOUNT_CELL, fontWeight: 600 }}>
              {formatINR(rentAmount)}
            </td>
          </tr>

          {/* Row 4: Water Bill + Meter Details */}
          <tr>
            <td style={{ ...CELL_BASE, wordBreak: 'break-word' }}>
              Water Bill{waterRef ? ` ${waterRef}` : ''}
            </td>
            <td style={{ ...AMOUNT_CELL, fontWeight: 600 }}>
              {formatINR(waterAmount)}
            </td>
          </tr>

          {/* Row 5: Maintenance (Cleaning) */}
          <tr>
            <td style={CELL_BASE}>Maintenance (Cleaning)</td>
            <td style={{ ...AMOUNT_CELL, fontWeight: 600 }}>
              {formatINR(cleaningAmount)}
            </td>
          </tr>

          {/* Row 6: Motor Bill */}
          <tr>
            <td style={CELL_BASE}>Motor Bill</td>
            <td style={{ ...AMOUNT_CELL, fontWeight: 600 }}>
              {formatINR(motorBill)}
            </td>
          </tr>

          {/* Row 7: Others */}
          <tr>
            <td style={CELL_BASE}>Others</td>
            <td style={{ ...AMOUNT_CELL, fontWeight: 600 }}>
              {formatINR(othersAmount)}
            </td>
          </tr>

          {/* Optional Row 7b: Last Month Balance */}
          {lastMonthBalance > 0 && (
            <tr>
              <td style={CELL_BASE}>Last Month Balance</td>
              <td style={{ ...AMOUNT_CELL, fontWeight: 600 }}>
                {formatINR(lastMonthBalance)}
              </td>
            </tr>
          )}

          {/* Row 8: Total Amount */}
          <tr>
            <td
              style={{
                ...CELL_BASE,
                backgroundColor: '#FFFF00',
                fontWeight: 700,
              }}
            >
              Total Amount
            </td>
            <td
              style={{
                ...AMOUNT_CELL,
                backgroundColor: '#FFC000',
                fontWeight: 700,
              }}
            >
              {formatINR(totalAmount)}
            </td>
          </tr>

          {/* Row 9: KEB Acc ID */}
          <tr>
            <td
              style={{
                ...CELL_BASE,
                color: '#C00000',
                fontWeight: 700,
              }}
            >
              KEB Acc ID: {kebAccId || 'N/A'}
            </td>
            <td style={AMOUNT_CELL}>{'\u00A0'}</td>
          </tr>

          {/* Row 10: KEB (BESCOM) Bill */}
          <tr>
            <td style={CELL_BASE}>KEB (BESCOM) Bill</td>
            <td style={{ ...AMOUNT_CELL, fontWeight: 700 }}>
              {formatINR(ebBillAmount)}
            </td>
          </tr>

          {/* Row 11+: Chronological Partial Payment History or Paid Date */}
          {paymentHistory.length > 0 ? (
            <>
              {paymentHistory.map((payment) => (
                <tr key={payment.id}>
                  <td
                    style={{
                      ...CELL_BASE,
                      backgroundColor: '#F0FDF4',
                      fontWeight: 600,
                      fontSize: '12px',
                    }}
                  >
                    Paid ({formatShortPaymentDate(payment.paid_date)} ·{' '}
                    {payment.payment_mode})
                  </td>
                  <td
                    style={{
                      ...AMOUNT_CELL,
                      backgroundColor: '#F0FDF4',
                      fontWeight: 700,
                      fontSize: '12px',
                    }}
                  >
                    {formatINR(payment.amount_paid)}
                  </td>
                </tr>
              ))}
              <tr>
                <td
                  style={{
                    ...CELL_BASE,
                    backgroundColor: '#FFFF00',
                    fontWeight: 700,
                  }}
                >
                  Total Paid
                </td>
                <td
                  style={{
                    ...AMOUNT_CELL,
                    backgroundColor: '#FFC000',
                    fontWeight: 700,
                  }}
                >
                  {formatINR(paidAmount)}
                </td>
              </tr>
              {pendingBalance > 0 && (
                <tr>
                  <td
                    style={{
                      ...CELL_BASE,
                      fontWeight: 700,
                      color: '#C00000',
                    }}
                  >
                    Balance Due
                  </td>
                  <td
                    style={{
                      ...AMOUNT_CELL,
                      fontWeight: 700,
                      color: '#C00000',
                    }}
                  >
                    {formatINR(pendingBalance)}
                  </td>
                </tr>
              )}
            </>
          ) : (
            <tr>
              <td
                style={{
                  ...CELL_BASE,
                  backgroundColor: '#FFFF00',
                  fontWeight: 700,
                }}
              >
                Paid Date
              </td>
              <td
                style={{
                  ...AMOUNT_CELL,
                  backgroundColor: '#FFC000',
                  fontWeight: 700,
                }}
              >
                {paidDateLabel || '\u00A0'}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
};

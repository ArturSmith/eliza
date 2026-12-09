import { describe, expect, it } from 'vitest';
import {
  parsePrintedAmount,
  validateDocument,
  type DocumentData,
} from '../packages/contracts/src/index';
function invoice(): DocumentData {
  return {
    documentType: 'Invoice',
    language: 'ru',
    title: 'Накладная',
    number: '',
    date: '',
    currency: 'NOK',
    summary: '',
    pages: 1,
    parties: [],
    fields: [],
    sections: [],
    additionalText: [],
    annotations: [],
    extractionWarnings: [],
    printedTotal: '510,60 NOK',
    tables: [
      {
        id: 'goods',
        title: 'Товары',
        columns: [
          { key: 'name', label: 'Товар', kind: 'text' },
          { key: 'quantity', label: 'Количество', kind: 'quantity' },
          { key: 'price', label: 'Цена без НДС, NOK', kind: 'price' },
          { key: 'tax', label: 'НДС', kind: 'text' },
          { key: 'amount', label: 'Всего с НДС, NOK', kind: 'amount' },
        ],
        rows: [{ rowNumber: '1', cells: ['Молоко', '24', '18,50', '15%', '510,60'] }],
        footerRows: [],
      },
    ],
  };
}
describe('printed invoice amounts and tax bases', () => {
  it.each(['3 264,16 NOK', 'NOK 3 264,16', '3264.16 NOK', '3 264,16 руб.', '€3 264,16'])(
    'reads a printed currency amount: %s',
    (text) => {
      expect(parsePrintedAmount(text)).toBe(326416n);
    },
  );
  it.each(['not a total', '3264.16 UNKNOWN', '3,264.161', '1 + 2'])(
    'does not strip arbitrary content from %s',
    (text) => {
      expect(parsePrintedAmount(text)).toBeNull();
    },
  );
  it('compares a net unit price with a gross line amount using the printed rate', () => {
    expect(validateDocument(invoice())).toMatchObject({
      printedTotal: '510.60',
      rowSum: '510.60',
      difference: '0.00',
      warnings: [],
    });
  });
  it('still reports an actual line arithmetic error', () => {
    const data = invoice();
    data.tables[0].rows[0].cells[4] = '511,60';
    expect(
      validateDocument(data).warnings.some((warning) => warning.includes('Quantity × price')),
    ).toBe(true);
  });
  it('does not invent a tax rate when the price and total use different bases', () => {
    const data = invoice();
    data.tables[0].rows[0].cells[3] = '';
    expect(validateDocument(data).warnings).toEqual([]);
  });
  it('handles explicit English net/gross labels and fractional quantities', () => {
    const data = invoice();
    data.tables[0].columns[2].label = 'Unit price excl. VAT';
    data.tables[0].columns[4].label = 'Amount incl. VAT';
    data.tables[0].rows[0].cells = ['Apples', '12,5', '16,00', '15%', '230,00'];
    data.printedTotal = '230,00 NOK';
    expect(validateDocument(data).warnings).toEqual([]);
  });
});

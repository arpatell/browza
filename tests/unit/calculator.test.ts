import { describe, expect, it } from 'vitest';
import { calculate, calculationAnswer, directExpression, explicitTablePlan, readCalculationPlan, tableAnswer, unitPriceExpression, wantsCalculation } from '../../src/calculator';

const orders = {
  name: 'orders.csv',
  clipped: false,
  text: 'order,team,status,units,unit_price\nA1,Aster,approved,2,10.50\nA2,Aster,pending,5,4\nB1,Birch,approved,3,2.25\n',
};

describe('calculator', () => {
  it('calculates decimals exactly', () => {
    expect(calculate('0.1 + 0.2')).toBe('0.3');
    expect(calculate('(5 * 12 - 10) / 4')).toBe('12.5');
  });

  it('reads arithmetic typed as a question', () => {
    expect(directExpression('What is 12 * 7?')).toBe('12 * 7');
    expect(directExpression('Tell me about Paris')).toBeUndefined();
  });

  it('turns a unit price word problem into a formula', () => {
    expect(unitPriceExpression('Three notebooks cost $4.25 each. Add a $2 shipping fee.')).toBe('3 * 4.25 + 2');
  });

  it('explains a failed calculation instead of throwing', () => {
    expect(calculationAnswer('2 * 21')).toContain('**42**');
    expect(calculationAnswer('1 / 0')).not.toContain('**');
  });

  it('only treats number questions as calculations', () => {
    expect(wantsCalculation('What is the total of 4 and 5?', false)).toBe(true);
    expect(wantsCalculation('Write a calculator function in Python', false)).toBe(false);
  });

  it('totals CSV rows that match every filter', () => {
    const plan = explicitTablePlan('sum(units * unit_price) from orders.csv where status=approved');
    expect(plan).toMatchObject({ csv: 'orders.csv', value: 'units', multiplier: 'unit_price', where: [{ column: 'status', value: 'approved' }] });
    expect(tableAnswer(orders, plan!)).toMatch(/^\*\*27\.75\*\*/);
  });

  it('rejects model plans that are not valid JSON plans', () => {
    expect(readCalculationPlan('{"expression":"3 * 4"}')).toEqual({ expression: '3 * 4' });
    expect(readCalculationPlan('The answer is 12')).toBeUndefined();
  });
});

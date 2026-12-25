import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ConfigOptionService } from './config-option.service';
import { ConfigOptionKind } from './constants/config-option.constants';
import { toDisplayLabel, toOptionValue } from './utils/config-option.util';

const USER_ID = '00000000-0000-0000-0000-000000000001';

/** A DataSource whose transaction returns the given settings and records each UPDATE. */
function serviceWithSettings(settings: Array<{ id: string; value: unknown }>) {
  const updates: Array<{ id: string; value: unknown }> = [];
  const manager = {
    query: jest.fn(async (query: string, params: unknown[]) => {
      if (query.includes('FOR UPDATE')) return settings;
      updates.push({ id: params[0] as string, value: JSON.parse(params[1] as string) });
      return [];
    }),
  };
  const dataSource = {
    transaction: jest.fn(async (work: (m: typeof manager) => unknown) => work(manager)),
  } as unknown as DataSource;
  return { service: new ConfigOptionService(dataSource), updates };
}

describe('config option helpers', () => {
  it('builds bank values in the seeded shape', () => {
    expect(toOptionValue('Punjab & Sind Bank')).toBe('punjab_and_sind_bank');
    expect(toOptionValue('  Saraswat  Co-op. Bank ')).toBe('saraswat_co_op_bank');
    expect(toOptionValue('!!!')).toBe('');
  });

  it('capitalises words but keeps short acronyms', () => {
    expect(toDisplayLabel('kanpur   dehat')).toBe('Kanpur Dehat');
    expect(toDisplayLabel('HSBC bank')).toBe('HSBC Bank');
    expect(toDisplayLabel('SBI')).toBe('SBI');
  });
});

describe('ConfigOptionService.addOption', () => {
  const banks = [
    { label: 'State Bank of India', value: 'sbi' },
    { label: 'Punjab National Bank', value: 'pnb' },
  ];

  it('appends a new bank to every setting of the list', async () => {
    const { service, updates } = serviceWithSettings([
      { id: 's1', value: banks },
      { id: 's2', value: banks },
    ]);

    const result = await service.addOption(
      { kind: ConfigOptionKind.BANK, label: 'saraswat bank' },
      USER_ID,
    );

    expect(result).toMatchObject({ label: 'Saraswat Bank', value: 'saraswat_bank', isNew: true });
    expect(updates.map((u) => u.id)).toEqual(['s1', 's2']);
    expect(updates[0].value).toEqual([
      ...banks,
      { label: 'Saraswat Bank', value: 'saraswat_bank' },
    ]);
  });

  it('returns the existing bank instead of adding it twice', async () => {
    const { service, updates } = serviceWithSettings([{ id: 's1', value: banks }]);

    const result = await service.addOption(
      { kind: ConfigOptionKind.BANK, label: 'punjab  national BANK' },
      USER_ID,
    );

    expect(result).toMatchObject({ label: 'Punjab National Bank', value: 'pnb', isNew: false });
    expect(updates).toHaveLength(0);
  });

  it('adds a city under the matching state only', async () => {
    const location = { 'uttar pradesh': ['kanpur', 'lucknow'], bihar: ['patna'] };
    const { service, updates } = serviceWithSettings([{ id: 's1', value: location }]);

    const result = await service.addOption(
      { kind: ConfigOptionKind.CITY, label: 'kanpur dehat', state: 'Uttar Pradesh' },
      USER_ID,
    );

    expect(result).toMatchObject({ value: 'Kanpur Dehat', isNew: true });
    expect(updates[0].value).toEqual({
      'uttar pradesh': ['kanpur', 'lucknow', 'Kanpur Dehat'],
      bihar: ['patna'],
    });
  });

  it('finds an existing city whatever its case', async () => {
    const { service, updates } = serviceWithSettings([
      { id: 's1', value: { 'uttar pradesh': ['kanpur'] } },
    ]);

    const result = await service.addOption(
      { kind: ConfigOptionKind.CITY, label: 'KANPUR', state: 'uttar pradesh' },
      USER_ID,
    );

    expect(result).toMatchObject({ value: 'kanpur', isNew: false });
    expect(updates).toHaveLength(0);
  });

  it('refuses a city without a known state', async () => {
    const { service } = serviceWithSettings([{ id: 's1', value: { bihar: ['patna'] } }]);

    await expect(
      service.addOption({ kind: ConfigOptionKind.CITY, label: 'Kanpur' }, USER_ID),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.addOption({ kind: ConfigOptionKind.CITY, label: 'Kanpur', state: 'Goa' }, USER_ID),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('keeps a degree as typed and builds a snake value', async () => {
    const { service, updates } = serviceWithSettings([
      { id: 's1', value: [{ label: 'B.Tech', value: 'b_tech' }] },
    ]);

    const result = await service.addOption(
      { kind: ConfigOptionKind.DEGREE, label: ' M.Pharm ' },
      USER_ID,
    );

    expect(result).toMatchObject({ label: 'M.Pharm', value: 'm_pharm', isNew: true });
    expect(updates[0].value).toEqual([
      { label: 'B.Tech', value: 'b_tech' },
      { label: 'M.Pharm', value: 'm_pharm' },
    ]);
  });

  it('matches PO units by exact case and uses the unit as its value', async () => {
    const units = [{ label: 'm', value: 'm' }];
    const { service, updates } = serviceWithSettings([{ id: 's1', value: units }]);

    const same = await service.addOption({ kind: ConfigOptionKind.PO_UNIT, label: 'm' }, USER_ID);
    expect(same).toMatchObject({ value: 'm', isNew: false });

    const other = await service.addOption({ kind: ConfigOptionKind.PO_UNIT, label: 'M' }, USER_ID);
    expect(other).toMatchObject({ label: 'M', value: 'M', isNew: true });
    expect(updates[0].value).toEqual([...units, { label: 'M', value: 'M' }]);
  });

  it('adds a vehicle service type that does not reset the service interval', async () => {
    const { service, updates } = serviceWithSettings([
      {
        id: 's1',
        value: [{ label: 'Regular Service', value: 'REGULAR_SERVICE', resetsInterval: true }],
      },
    ]);

    const result = await service.addOption(
      { kind: ConfigOptionKind.VEHICLE_SERVICE_TYPE, label: 'tyre change' },
      USER_ID,
    );

    expect(result).toMatchObject({ label: 'Tyre Change', value: 'TYRE_CHANGE' });
    expect((updates[0].value as unknown[])[1]).toEqual({
      label: 'Tyre Change',
      value: 'TYRE_CHANGE',
      resetsInterval: false,
    });
  });

  it('stores a project type under name, like the seeded ones', async () => {
    const { service, updates } = serviceWithSettings([
      { id: 's1', value: [{ name: 'civil', label: 'Civil' }] },
    ]);

    const existing = await service.addOption(
      { kind: ConfigOptionKind.PROJECT_TYPE, label: 'CIVIL' },
      USER_ID,
    );
    expect(existing).toMatchObject({ value: 'civil', isNew: false });

    const added = await service.addOption(
      { kind: ConfigOptionKind.PROJECT_TYPE, label: 'solar power' },
      USER_ID,
    );
    expect(added).toMatchObject({ label: 'Solar Power', value: 'solar_power', isNew: true });
    expect((updates[0].value as unknown[])[1]).toEqual({
      label: 'Solar Power',
      name: 'solar_power',
    });
  });

  it('reports a list that is not set up', async () => {
    const { service } = serviceWithSettings([]);

    await expect(
      service.addOption({ kind: ConfigOptionKind.BANK, label: 'Any Bank' }, USER_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

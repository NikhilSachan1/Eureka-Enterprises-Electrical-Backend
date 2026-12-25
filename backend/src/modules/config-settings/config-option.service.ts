import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { AddConfigOptionDto, AddConfigOptionResult } from './dto/add-config-option.dto';
import {
  CONFIG_OPTION_CITY_KEY,
  CONFIG_OPTION_ERRORS,
  CONFIG_OPTION_LIST_RULES,
  CONFIG_OPTION_RESPONSES,
  ConfigOptionKind,
  ConfigOptionListRule,
} from './constants/config-option.constants';
import {
  buildLockSettingsByKeyQuery,
  buildUpdateSettingValueQuery,
} from './queries/config-option.queries';
import {
  buildOptionLabel,
  buildOptionValue,
  ConfigListOption,
  findCity,
  findListOption,
  findStateKey,
  isOptionList,
  isStateCityMap,
  toDisplayLabel,
  toOptionValue,
} from './utils/config-option.util';

interface LockedSetting {
  id: string;
  value: unknown;
}

interface OptionChange {
  label: string;
  value: string;
  isNew: boolean;
  /** Each setting's value after the addition; null where it already had the option. */
  nextValues: Array<unknown | null>;
}

/**
 * Adds a missing option (bank, city, designation, unit…) from the form the user is filling,
 * without the full configuration edit permission. Only appends: existing options are never
 * renamed, reordered or removed.
 */
@Injectable()
export class ConfigOptionService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async addOption(dto: AddConfigOptionDto, userId: string): Promise<AddConfigOptionResult> {
    const rule = dto.kind === ConfigOptionKind.CITY ? null : CONFIG_OPTION_LIST_RULES[dto.kind];
    const key = rule?.key ?? CONFIG_OPTION_CITY_KEY;

    return this.dataSource.transaction(async (manager) => {
      const settings = await this.lockSettings(manager, key);
      const change = rule
        ? this.planListAddition(settings, rule, dto.label)
        : this.planCityAddition(settings, key, dto.label, dto.state);

      for (const [index, nextValue] of change.nextValues.entries()) {
        if (nextValue === null) continue;
        const { query, params } = buildUpdateSettingValueQuery(
          settings[index].id,
          nextValue,
          userId,
        );
        await manager.query(query, params);
      }

      return {
        message: change.isNew
          ? CONFIG_OPTION_RESPONSES.ADDED(change.label)
          : CONFIG_OPTION_RESPONSES.ALREADY_THERE(change.label),
        kind: dto.kind,
        label: change.label,
        value: change.value,
        isNew: change.isNew,
      };
    });
  }

  private async lockSettings(manager: EntityManager, key: string): Promise<LockedSetting[]> {
    const { query, params } = buildLockSettingsByKeyQuery(key);
    const settings: LockedSetting[] = await manager.query(query, params);
    if (!settings.length) {
      throw new NotFoundException(CONFIG_OPTION_ERRORS.CONFIG_NOT_FOUND(key));
    }
    return settings;
  }

  private planListAddition(
    settings: LockedSetting[],
    rule: ConfigOptionListRule,
    rawLabel: string,
  ): OptionChange {
    const label = buildOptionLabel(rule, rawLabel);
    const value = buildOptionValue(rule, label);
    if (!value) throw new BadRequestException(CONFIG_OPTION_ERRORS.INVALID_LABEL);

    const lists = settings.map((setting) => {
      if (!isOptionList(setting.value, rule.valueField)) {
        throw new BadRequestException(CONFIG_OPTION_ERRORS.BAD_LIST_SHAPE(rule.key));
      }
      return setting.value;
    });

    const existing = findListOption(lists[0], rule, label, value);
    const option: ConfigListOption = existing ?? {
      label,
      [rule.valueField]: value,
      ...rule.defaults,
    };
    const optionValue = String(option[rule.valueField]);

    return {
      label: option.label,
      value: optionValue,
      isNew: !existing,
      nextValues: lists.map((list) =>
        findListOption(list, rule, option.label, optionValue) ? null : [...list, option],
      ),
    };
  }

  private planCityAddition(
    settings: LockedSetting[],
    key: string,
    rawLabel: string,
    state: string | undefined,
  ): OptionChange {
    if (!state) throw new BadRequestException(CONFIG_OPTION_ERRORS.STATE_REQUIRED);

    const maps = settings.map((setting) => {
      if (!isStateCityMap(setting.value)) {
        throw new BadRequestException(CONFIG_OPTION_ERRORS.BAD_LIST_SHAPE(key));
      }
      return setting.value;
    });

    const stateKey = findStateKey(maps[0], state);
    if (!stateKey) throw new BadRequestException(CONFIG_OPTION_ERRORS.STATE_NOT_FOUND);

    const city = toDisplayLabel(rawLabel);
    if (!toOptionValue(city)) throw new BadRequestException(CONFIG_OPTION_ERRORS.INVALID_LABEL);

    const existing = findCity(maps[0][stateKey], city);
    const stored = existing ?? city;

    return {
      label: stored,
      value: stored,
      isNew: !existing,
      nextValues: maps.map((map) => {
        const cities = map[stateKey];
        if (!cities || findCity(cities, stored)) return null;
        return { ...map, [stateKey]: [...cities, stored] };
      }),
    };
  }
}

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { AddConfigOptionDto, AddConfigOptionResult } from './dto/add-config-option.dto';
import {
  CONFIG_OPTION_ERRORS,
  CONFIG_OPTION_KEY_BY_KIND,
  CONFIG_OPTION_RESPONSES,
  ConfigOptionKind,
} from './constants/config-option.constants';
import {
  buildLockSettingsByKeyQuery,
  buildUpdateSettingValueQuery,
} from './queries/config-option.queries';
import {
  findCity,
  findLabelValueOption,
  findStateKey,
  isLabelValueList,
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
 * Adds a missing bank or city from the form the user is filling, without the full configuration
 * edit permission. Only appends: existing options are never renamed, reordered or removed.
 */
@Injectable()
export class ConfigOptionService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async addOption(dto: AddConfigOptionDto, userId: string): Promise<AddConfigOptionResult> {
    const key = CONFIG_OPTION_KEY_BY_KIND[dto.kind];

    return this.dataSource.transaction(async (manager) => {
      const settings = await this.lockSettings(manager, key);
      const change =
        dto.kind === ConfigOptionKind.BANK
          ? this.planBankAddition(settings, key, dto.label)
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

  private planBankAddition(settings: LockedSetting[], key: string, rawLabel: string): OptionChange {
    const label = toDisplayLabel(rawLabel);
    const value = toOptionValue(label);
    if (!value) throw new BadRequestException(CONFIG_OPTION_ERRORS.INVALID_LABEL);

    const lists = settings.map((setting) => {
      if (!isLabelValueList(setting.value)) {
        throw new BadRequestException(CONFIG_OPTION_ERRORS.BAD_LIST_SHAPE(key));
      }
      return setting.value;
    });

    const existing = findLabelValueOption(lists[0], label, value);
    const option = existing ?? { label, value };

    return {
      ...option,
      isNew: !existing,
      nextValues: lists.map((list) =>
        findLabelValueOption(list, option.label, option.value) ? null : [...list, option],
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

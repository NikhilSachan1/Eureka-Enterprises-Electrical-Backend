import { CONFIGURATION_KEYS } from 'src/utils/master-constants/master-constants';
import { PO_UNITS_CONFIG_KEY } from 'src/modules/purchase-orders/constants/purchase-order.constants';

/** The dropdowns a user may add a missing option to, straight from the form they are filling. */
export enum ConfigOptionKind {
  BANK = 'BANK',
  CITY = 'CITY',
  DESIGNATION = 'DESIGNATION',
  DEGREE = 'DEGREE',
  BRANCH = 'BRANCH',
  PO_UNIT = 'PO_UNIT',
  PROJECT_WORK_TYPE = 'PROJECT_WORK_TYPE',
  PROJECT_TYPE = 'PROJECT_TYPE',
  VEHICLE_SERVICE_TYPE = 'VEHICLE_SERVICE_TYPE',
  ASSET_CATEGORY = 'ASSET_CATEGORY',
}

/** Project types; no backend constant exists for it yet. */
const SITE_TYPES_CONFIG_KEY = 'site_types';

/** How the typed name is stored as the option's label. */
export enum ConfigOptionLabelStyle {
  /** "kanpur dehat" → "Kanpur Dehat"; short all-caps words such as HSBC stay as typed. */
  TITLE = 'TITLE',
  /** Kept as typed (spaces collapsed): "B.Tech", "mm", "kVA". */
  AS_TYPED = 'AS_TYPED',
}

/** How the option's value is built from its label, matching the values already in the list. */
export enum ConfigOptionValueStyle {
  /** "Punjab & Sind Bank" → "punjab_and_sind_bank". */
  SNAKE = 'SNAKE',
  /** "Hand Tool" → "HAND_TOOL". */
  UPPER_SNAKE = 'UPPER_SNAKE',
  /** The value is the label itself ("Testing", "Nos"). */
  LABEL = 'LABEL',
}

/** A dropdown stored as a list of `{ label, <valueField> }` objects. */
export interface ConfigOptionListRule {
  key: string;
  labelStyle: ConfigOptionLabelStyle;
  valueStyle: ConfigOptionValueStyle;
  /** Property that holds the value: `value`, or `name` for project types. */
  valueField: 'value' | 'name';
  /** Units differ by case ("m" and "M" are not the same), so they are matched as typed. */
  caseSensitive?: boolean;
  /** Extra properties a new option carries, so code reading the list sees a safe default. */
  defaults?: Record<string, unknown>;
}

export const CONFIG_OPTION_LIST_RULES: Record<
  Exclude<ConfigOptionKind, ConfigOptionKind.CITY>,
  ConfigOptionListRule
> = {
  [ConfigOptionKind.BANK]: {
    key: CONFIGURATION_KEYS.BANK_NAMES,
    labelStyle: ConfigOptionLabelStyle.TITLE,
    valueStyle: ConfigOptionValueStyle.SNAKE,
    valueField: 'value',
  },
  [ConfigOptionKind.DESIGNATION]: {
    key: CONFIGURATION_KEYS.DESIGNATIONS,
    labelStyle: ConfigOptionLabelStyle.TITLE,
    valueStyle: ConfigOptionValueStyle.SNAKE,
    valueField: 'value',
  },
  [ConfigOptionKind.DEGREE]: {
    key: CONFIGURATION_KEYS.DEGREES,
    labelStyle: ConfigOptionLabelStyle.AS_TYPED,
    valueStyle: ConfigOptionValueStyle.SNAKE,
    valueField: 'value',
  },
  [ConfigOptionKind.BRANCH]: {
    key: CONFIGURATION_KEYS.BRANCHES,
    labelStyle: ConfigOptionLabelStyle.TITLE,
    valueStyle: ConfigOptionValueStyle.SNAKE,
    valueField: 'value',
  },
  [ConfigOptionKind.PO_UNIT]: {
    key: PO_UNITS_CONFIG_KEY,
    labelStyle: ConfigOptionLabelStyle.AS_TYPED,
    valueStyle: ConfigOptionValueStyle.LABEL,
    valueField: 'value',
    caseSensitive: true,
  },
  [ConfigOptionKind.PROJECT_WORK_TYPE]: {
    key: CONFIGURATION_KEYS.SITE_WORK_TYPES,
    labelStyle: ConfigOptionLabelStyle.TITLE,
    valueStyle: ConfigOptionValueStyle.LABEL,
    valueField: 'value',
  },
  [ConfigOptionKind.PROJECT_TYPE]: {
    key: SITE_TYPES_CONFIG_KEY,
    labelStyle: ConfigOptionLabelStyle.TITLE,
    valueStyle: ConfigOptionValueStyle.SNAKE,
    valueField: 'name',
  },
  [ConfigOptionKind.VEHICLE_SERVICE_TYPE]: {
    key: CONFIGURATION_KEYS.VEHICLE_SERVICE_TYPES,
    labelStyle: ConfigOptionLabelStyle.TITLE,
    valueStyle: ConfigOptionValueStyle.UPPER_SNAKE,
    valueField: 'value',
    // A service type added from the form does not restart the service-due interval.
    defaults: { resetsInterval: false },
  },
  [ConfigOptionKind.ASSET_CATEGORY]: {
    key: CONFIGURATION_KEYS.ASSET_CATEGORIES,
    labelStyle: ConfigOptionLabelStyle.TITLE,
    valueStyle: ConfigOptionValueStyle.UPPER_SNAKE,
    valueField: 'value',
  },
};

export const CONFIG_OPTION_CITY_KEY = CONFIGURATION_KEYS.LOCATION;

export const CONFIG_OPTION_PERMISSION = 'configuration.add-option';

export const CONFIG_OPTION_LIMITS = {
  LABEL_MIN: 1,
  LABEL_MAX: 80,
} as const;

export const CONFIG_OPTION_ERRORS = {
  CONFIG_NOT_FOUND: (key: string) => `The '${key}' list is not set up yet`,
  STATE_REQUIRED: 'Choose the state the city belongs to',
  STATE_NOT_FOUND: 'That state is not in the list. Add the state from Configuration first',
  INVALID_LABEL: 'Enter a name with at least one letter or digit',
  BAD_LIST_SHAPE: (key: string) => `The '${key}' list is not in the expected shape`,
} as const;

export const CONFIG_OPTION_RESPONSES = {
  ADDED: (label: string) => `${label} added to the list`,
  ALREADY_THERE: (label: string) => `${label} is already in the list`,
} as const;

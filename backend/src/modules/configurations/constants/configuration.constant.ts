export enum ConfigurationValueType {
  JSON = 'json',
  ARRAY = 'array',
  NUMBER = 'number',
  TEXT = 'text',
  BOOLEAN = 'boolean',
}

export const CONFIGURATION_ERRORS = {
  CONFIGURATION_KEY_ALREADY_EXISTS: `Configuration key {{key}} already exists`,
  NOT_FOUND: 'Configuration not found',
  LOCKED_EDIT: 'This configuration is managed on its own screen and cannot be edited here',
  LOCKED_DELETE: 'This configuration is managed on its own screen and cannot be deleted',
};

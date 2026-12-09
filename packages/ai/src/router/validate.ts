/* eslint-disable @typescript-eslint/no-unused-vars -- stub until implemented */
import type { Validator } from "./types.ts";

const todo = (): never => {
  throw new Error("not implemented");
};

export const string = (): Validator<string> => todo;
export const number = (): Validator<number> => todo;
export const boolean = (): Validator<boolean> => todo;
export const literal = <T extends string>(..._values: T[]): Validator<T> => todo;
export const array = <T>(_item: Validator<T>): Validator<T[]> => todo;
export const optional = <T>(_item: Validator<T>): Validator<T | undefined> => todo;
export const nullable = <T>(_item: Validator<T>): Validator<T | null> => todo;
export const object = <T>(_shape: { [K in keyof T]: Validator<T[K]> }): Validator<T> => todo;

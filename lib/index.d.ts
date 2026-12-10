import { APP_DIR_NAME } from './constants.js';
import { createEngine } from './engine/index.js';
import type { DshContext } from './dsh.js';
export declare const name = "@0xbbdd/dsh-sync";
export declare const inject: string[];
export declare function apply(ctx: DshContext): void;
export { apply as start, name as pluginName, createEngine, APP_DIR_NAME };

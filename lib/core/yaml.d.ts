export declare class RawExpression {
    readonly text: string;
    constructor(text: string);
}
export type Emittable = RawExpression | string | number | boolean | null | Emittable[] | {
    [key: string]: Emittable;
};
export declare function emitYaml(value: Emittable, baseIndent?: number): string;
export declare function emitPatchEntry(entry: {
    [key: string]: Emittable;
}): string;

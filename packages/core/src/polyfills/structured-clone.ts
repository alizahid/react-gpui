import structuredClone from "@ungap/structured-clone";
import { globals } from "../host";

globals.structuredClone ??= structuredClone;

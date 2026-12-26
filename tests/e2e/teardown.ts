import { SHARED, stopPaseo } from "./paseo";

export default function teardown() {
  stopPaseo(SHARED);
}

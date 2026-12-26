import { main } from "./cloud-thread";
import { logFailure } from "./failure";

// Exit 0 whatever happens: on PreToolUse another code can refuse the tool.
main().catch(logFailure);

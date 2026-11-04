"""Renders templates of the Home Assistant package with Jinja2 and the few functions of Home Assistant they use (now,
states, state_attr, the float filter with a default), for tests/contracts/ha-package-render.test.js.

Reads JSON on stdin: {"now": ISO time, "states": {entity: {"state": ..., "attributes": {...}}}, "vars": {...},
"steps": [[name, template], ...]} and prints {name: rendered} as JSON. Each step sees the variables rendered before it,
as the variables of an automation do.
"""
import datetime
import json
import sys

from jinja2 import Environment

# UTF-8 whatever the locale: Windows would read stdin in its code page.
data = json.loads(sys.stdin.buffer.read().decode("utf-8"))
now = datetime.datetime.fromisoformat(data["now"].replace("Z", "+00:00"))
states = data.get("states", {})


def ha_float(value, default=None):
    # Home Assistant's float: the default for what it cannot convert, an error without one.
    try:
        return float(value)
    except (TypeError, ValueError):
        if default is None:
            raise
        return default


env = Environment()
env.globals.update(
    now=lambda: now,
    states=lambda entity: states.get(entity, {}).get("state", "unknown"),
    state_attr=lambda entity, attr: states.get(entity, {}).get("attributes", {}).get(attr),
)
env.filters["float"] = ha_float

context = dict(data.get("vars", {}))
out = {}
for name, template in data["steps"]:
    out[name] = env.from_string(template).render(**context).strip()
    context[name] = out[name]
print(json.dumps(out))

"""Renders Home Assistant templates with Jinja2 and the few functions of Home Assistant they use (now, states,
state_attr, integration_entities, device_attr, the float filter with a default, to_json), for the tests that load
tests/contracts/ha-jinja.js: the templates of the HA package and those the workflows send to HA.

Reads JSON on stdin: {"now": ISO time, "states": {entity: {"state": ..., "attributes": {...}}}, "integrations":
{integration: [entity, ...]}, "devices": {entity: {attribute: value}}, "vars": {...}, "steps": [[name, template], ...]}
and prints {name: rendered} as JSON. Each step sees the variables rendered before it, as the variables of an
automation do.
"""
import datetime
import json
import sys

from jinja2 import Environment

# UTF-8 whatever the locale: Windows would read stdin in its code page.
data = json.loads(sys.stdin.buffer.read().decode("utf-8"))
now = datetime.datetime.fromisoformat(data.get("now", "2026-01-01T00:00:00Z").replace("Z", "+00:00"))
states = data.get("states", {})
integrations = data.get("integrations", {})
devices = data.get("devices", {})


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
    integration_entities=lambda name: list(integrations.get(name, [])),
    # The device of the entity; None for an entity without a device, as in Home Assistant.
    device_attr=lambda entity, attr: devices.get(entity, {}).get(attr),
)
env.filters["float"] = ha_float
env.filters["to_json"] = lambda value: json.dumps(value, separators=(",", ":"))

context = dict(data.get("vars", {}))
out = {}
for name, template in data["steps"]:
    out[name] = env.from_string(template).render(**context).strip()
    context[name] = out[name]
print(json.dumps(out))

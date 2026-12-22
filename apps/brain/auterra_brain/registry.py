"""Logical agent registry. Agents are policy profiles, not separate LLM runtimes."""
from __future__ import annotations

from dataclasses import dataclass, replace


@dataclass(frozen=True)
class AgentDefinition:
    id: str
    title: str
    department: str
    required_scopes: tuple[str, ...]
    allowed_tools: tuple[str, ...]
    allowed_classifications: tuple[str, ...]
    max_steps: int = 8


_BASE_READ = ("brain.run", "memory.read")
_BASE_TOOLS = ("memory.search",)
_SAFE_CLASSES = ("public", "internal")


def _agents() -> dict[str, AgentDefinition]:
    rows = [
        ("executive", "Executive Advisor", "management"),
        ("sales_b2b", "B2B Sales Assistant", "sales"),
        ("sales_b2c", "B2C Sales Assistant", "sales"),
        ("finance", "Finance Analyst", "finance"),
        ("procurement", "Procurement Analyst", "procurement"),
        ("warehouse", "Warehouse Assistant", "warehouse"),
        ("logistics", "Logistics Assistant", "logistics"),
        ("hr", "HR Assistant", "hr"),
        ("marketing", "Marketing Assistant", "marketing"),
        ("marketplace", "Marketplace Assistant", "marketplace"),
        ("support", "Customer Support Assistant", "support"),
        ("security", "Security Assistant", "security"),
    ]
    agents = {
        agent_id: AgentDefinition(
            id=agent_id, title=title, department=department, required_scopes=_BASE_READ,
            allowed_tools=_BASE_TOOLS + ("memory.create_draft",), allowed_classifications=_SAFE_CLASSES,
        )
        for agent_id, title, department in rows
    }
    # High-risk tools exist only for explicitly registered agents; approval + step-up still apply.
    agents["executive"] = replace(agents["executive"], allowed_tools=agents["executive"].allowed_tools + ("memory.publish", "erp.reserve"))
    return agents


DEFAULT_AGENTS: dict[str, AgentDefinition] = _agents()


class AgentRegistry:
    def __init__(self, agents: dict[str, AgentDefinition] | None = None):
        self._agents = dict(agents or DEFAULT_AGENTS)

    def get(self, agent_id: str) -> AgentDefinition | None:
        return self._agents.get(agent_id)

    def list(self) -> list[AgentDefinition]:
        return [self._agents[k] for k in sorted(self._agents)]

    def register(self, definition: AgentDefinition) -> None:
        if definition.id in self._agents:
            raise ValueError("agent already registered")
        if not definition.allowed_tools or not definition.required_scopes:
            raise ValueError("agent must declare tools and scopes")
        self._agents[definition.id] = definition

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
    # Display persona only (the "employee" shown in chat); never used for authorization.
    persona: str = ""
    position: str = ""


_BASE_READ = ("brain.run", "memory.read")
_BASE_TOOLS = ("memory.search",)
_SAFE_CLASSES = ("public", "internal")


def _agents() -> dict[str, AgentDefinition]:
    rows = [
        ("executive", "Executive Advisor", "management", "Алина Каримова", "Советник руководителя"),
        ("sales_b2b", "B2B Sales Assistant", "sales", "Данияр Ахметов", "Менеджер B2B-продаж"),
        ("sales_b2c", "B2C Sales Assistant", "sales", "Мария Ли", "Менеджер розничных продаж"),
        ("finance", "Finance Analyst", "finance", "Ерлан Сейтов", "Финансовый аналитик"),
        ("procurement", "Procurement Analyst", "procurement", "Ольга Ким", "Специалист по закупкам"),
        ("warehouse", "Warehouse Assistant", "warehouse", "Арман Жумабаев", "Кладовщик-координатор"),
        ("logistics", "Logistics Assistant", "logistics", "Тимур Беков", "Логист"),
        ("hr", "HR Assistant", "hr", "Айгерим Нурланова", "HR-менеджер"),
        ("marketing", "Marketing Assistant", "marketing", "Дина Смагулова", "Маркетолог"),
        ("marketplace", "Marketplace Assistant", "marketplace", "Руслан Исаев", "Менеджер маркетплейсов"),
        ("support", "Customer Support Assistant", "support", "Асель Омарова", "Специалист поддержки"),
        ("security", "Security Assistant", "security", "Виктор Петров", "Аналитик безопасности"),
    ]
    agents = {
        agent_id: AgentDefinition(
            id=agent_id, title=title, department=department, required_scopes=_BASE_READ,
            allowed_tools=_BASE_TOOLS + ("memory.create_draft", "memory.person_read", "memory.person_write"), allowed_classifications=_SAFE_CLASSES,
            persona=persona, position=position,
        )
        for agent_id, title, department, persona, position in rows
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

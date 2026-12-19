// Define one catalog taxonomy for menus, filters and the schematic selector; entries do not imply vehicle fitment.
export const categories = [{ id: '', name: 'Все детали' }, { id: 'brakes', name: 'Тормозная система' }, { id: 'filters', name: 'Фильтры' }, { id: 'suspension', name: 'Подвеска' }, { id: 'engine', name: 'Двигатель' }];
export const partGroups = [
  { id: 'brakes', name: 'Тормозная система', note: 'Диски и колодки', items: ['Диск тормозной', 'Колодки тормозные'] },
  { id: 'suspension', name: 'Подвеска', note: 'Амортизаторы и стойки', items: ['Амортизатор', 'Стойка'] },
  { id: 'engine', name: 'Двигатель', note: 'Свечи и зажигание', items: ['Свеча зажигания'] },
  { id: 'filters', name: 'Фильтры', note: 'Масляные и воздушные', items: ['Фильтр масляный', 'Фильтр воздушный'] },
];

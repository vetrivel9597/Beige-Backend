function returnValues(order, lines) {
  const netItems = Math.max(0, Math.round((Number(order.amount) - Number(order.shippingCharge || 0)) * 100));
  const gross = lines.map(({ detail }) => {
    const total = Number(detail.total);
    const unit = Number(detail.discount_price) || Number(detail.price) || 0;
    return BigInt(Math.max(0, Math.round((total > 0 ? total : unit * detail.quantity) * 100)));
  });
  const grossTotal = gross.reduce((sum, amount) => sum + amount, 0n);
  if (!grossTotal) return lines.map(() => 0);
  const net = BigInt(netItems) < grossTotal ? BigInt(netItems) : grossTotal;
  const allocated = gross.map((amount) => Number(amount * net / grossTotal));
  const remainders = gross.map((amount, index) => ({ index, remainder: amount * net % grossTotal }))
    .sort((left, right) => left.remainder > right.remainder ? -1 : left.remainder < right.remainder ? 1 : left.index - right.index);
  const leftover = Number(net) - allocated.reduce((sum, amount) => sum + amount, 0);
  for (const { index } of remainders.slice(0, leftover)) allocated[index] += 1;
  return allocated;
}

module.exports = { returnValues };

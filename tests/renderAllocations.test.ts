import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { expect, it } from 'vitest';

// Guard explicit allocations in our hot loops independently of JIT optimizations.
// Engine-internal numeric boxing and library internals are outside this check.
it('keeps camera and tick interpolation temporaries out of the frame loop', () => {
  const allocations: string[] = [];
  function check(path: string, start: string, end?: string) {
    const source = readFileSync(path, 'utf8');
    const from = source.indexOf(start);
    const to = end ? source.indexOf(end, from) : source.length;
    expect(from).toBeGreaterThanOrEqual(0);
    expect(to).toBeGreaterThan(from);
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node) {
      if (node.end < from || node.pos >= to) return;
      if (node.getStart(file) >= from && (ts.isNewExpression(node) || ts.isObjectLiteralExpression(node) ||
        ts.isArrayLiteralExpression(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node) ||
        ts.isSpreadElement(node) || ts.isForOfStatement(node) ||
        (ts.isCallExpression(node) && /\.(clone|map|slice|filter|create)$/.test(node.expression.getText(file))))) {
        allocations.push(path + ' ' + node.getText(file));
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  check('src/graphics/cameraSystem.ts', '  step(', 'export class CameraSystem');
  check('src/graphics/cameraSystem.ts', '  public sampleRoad(');
  check('src/physics/contactMetrics.ts', '  let right =');
  check('src/sim/renderPose.ts', 'export function interpolatePose');
  check('src/sim/simulator.ts', 'const fraction = clamp(this.physicsAccumulator', 'if (this.tyreMarks.mesh');
  check('src/sim/simulator.ts', 'const alpha = this.playerPoseReady', 'const renderDt =');
  check('src/graphics/tyreSmoke.ts', '  private random()');
  expect(allocations).toEqual([]);
});

import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import {
  isSceneRuntimeFile,
  sceneRuntimeFile,
  sceneRuntimeVersion,
} from './scene-runtime/scene-runtime';

/** The version is in the path, so a copy never changes under its URL. */
export const SCENE_RUNTIME_CACHE_CONTROL =
  'public, max-age=31536000, immutable';

/**
 * The code that draws a 3D template's pictures (the runner and three.js), for
 * the editor's browser to load into a Worker. It is library code with no
 * user content, so no login is asked for. No guard is applied, and `@Public()`
 * says so.
 */
@ApiTags('Templates (public)')
@Public()
@Controller('public/scene-runtime')
export class SceneRuntimeController {
  @Get(':version/:file')
  @ApiOperation({
    summary:
      'One file of the scene runtime: runner.js, three.module.js or three.core.js',
  })
  @ApiOkResponse({
    description: 'The file as JavaScript, gzipped when accepted',
  })
  @ApiNotFoundResponse({
    description: 'Another file name, or a version that is not the current one',
  })
  file(
    @Param('version') version: string,
    @Param('file') file: string,
    @Req() req: Request,
    @Res() res: Response,
  ): void {
    if (version !== sceneRuntimeVersion() || !isSceneRuntimeFile(file)) {
      throw new NotFoundException();
    }
    const { plain, gzip } = sceneRuntimeFile(file);
    const gzipped = Boolean(req.acceptsEncodings('gzip'));
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    res.setHeader('Cache-Control', SCENE_RUNTIME_CACHE_CONTROL);
    // The requests come from a sandboxed frame, whose origin is "null". These
    // replace what `app.enableCors` set: its Allow-Origin names only the app,
    // and its Allow-Credentials has no meaning next to "*".
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.removeHeader('Access-Control-Allow-Credentials');
    res.vary('Accept-Encoding');
    if (gzipped) res.setHeader('Content-Encoding', 'gzip');
    res.send(gzipped ? gzip : plain);
  }
}

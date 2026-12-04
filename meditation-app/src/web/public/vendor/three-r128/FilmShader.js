( function () {

	// FilmShader from Three.js r128

	const FilmShader = {

		uniforms: {

			'tDiffuse': { value: null },
			'time': { value: 0 },
			'nIntensity': { value: 0.5 },
			'sIntensity': { value: 0.05 },
			'sCount': { value: 4096 },
			'grayscale': { value: 0 }

		},

		vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,

		fragmentShader: `#include <common>
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform float time;
uniform float nIntensity;
uniform float sIntensity;
uniform float sCount;
uniform float grayscale;
float rand( vec2 co ) { return fract( sin( dot( co.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
void main() {
	vec4 color = texture2D( tDiffuse, vUv );
	// grain
	float gray = rand( vUv * sCount ) * nIntensity;
	color.rgb += gray;
	// scanlines
	vec2 uv = vUv;
	uv.y += rand( vec2( 0.0, uv.y ) ) * sIntensity;
	color = texture2D( tDiffuse, uv );
	// grayscale
	if ( grayscale > 0.5 ) {
		color.rgb = vec3( dot( color.rgb, vec3( 0.299, 0.587, 0.114 ) ) );
	}
	gl_FragColor = color;
}`

	};

	THREE.FilmShader = FilmShader;

} )();
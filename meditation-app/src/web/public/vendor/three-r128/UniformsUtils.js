( function () {

	/**
 * UniformsUtils from Three.js r128
 * Utilities for uniform manipulation
 */

	const UniformsUtils = {

		merge: function ( uniforms ) {

			var u, p, tmp, merged = {};

			for ( u = 0; u < uniforms.length; u ++ ) {

				tmp = UniformsUtils.clone( uniforms[ u ] );

				for ( p in tmp ) {

					merged[ p ] = tmp[ p ];

				}

			}

			return merged;

		},

		clone: function ( uniforms_src ) {

			var p, tmp, cloned = {};

			for ( p in uniforms_src ) {

				tmp = uniforms_src[ p ];

				if ( tmp instanceof Array ) {

					cloned[ p ] = tmp.slice();

				} else if ( tmp !== null && typeof tmp === 'object' ) {

					cloned[ p ] = UniformsUtils.clone( tmp );

				} else {

					cloned[ p ] = tmp;

				}

			}

			return cloned;

		}

	};

	THREE.UniformsUtils = UniformsUtils;

} )();